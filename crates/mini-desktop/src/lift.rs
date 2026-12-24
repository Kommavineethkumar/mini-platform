//! macOS: a window's shell webview lifted above its live pages while overlays are open (CONTRACT § 5, "Pop-ups over
//! native pages", [`crate::occlusion::Mode::Lift`]). No snapshots: the pages keep painting and scrolling underneath.
//!
//! Three pieces, all undone by [`lower`]:
//!
//! - **Order.** The shell moves above the page containers with `sortSubviewsUsingFunction:context:`, which reorders
//!   the content view's subviews in place: no view leaves the window, so WebKit sees no window change and the first
//!   responder stays where it is.
//! - **Mask.** A layer mask on the shell shows it everywhere except over the pages, plus the overlay boxes. The shell's
//!   own pane backgrounds behind the pages therefore never cover them.
//! - **Hit test.** On macOS 27+ only overlays that capture all clicks can lift, using the shell's normal hit test.
//!   On earlier systems the shell's class is swapped once for a runtime subclass overriding `hitTest:`: inside a page and
//!   outside every overlay box it answers `nil`, so AppKit goes on to the page below (clicks, scrolling, the cursor).
//!   A modal overlay (its backdrop catches clicks) takes every click. When the shell is not lifted the override only
//!   calls up to the original implementation.
//!
//! Geometry is in window logical points, top-left origin (the shell webview fills the content view).

use crate::occlusion::Rect;
use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, Sel};
use objc2::{msg_send, sel};
use objc2_app_kit::{NSResponder, NSUserInterfaceItemIdentification, NSView};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::CGMutablePath;
use objc2_foundation::{ns_string, NSComparisonResult, NSPoint};
use objc2_quartz_core::{CALayer, CAShapeLayer, CATransaction};
use objc2_web_kit::WKWebView;
use std::cell::RefCell;
use std::ffi::{c_void, CString};
use std::ptr::NonNull;

/// The identifier [`crate::macos::ChildContainer`] gives a page's container, so the restacking can tell pages apart.
pub const PAGE_ID: &str = "mini.page";
/// The prefix of the runtime subclass a lifted shell gets (followed by its original class name).
const CLASS_PREFIX: &str = "MiniLifted_";

/// Where a lifted shell's overlays and the window's visible pages are, in window logical points.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Geometry {
    pub pages: Vec<Rect>,
    /// Each overlay box and its corner radius.
    pub boxes: Vec<(Rect, f64)>,
    /// A backdrop catches every click.
    pub modal: bool,
    /// An overlay holds the keyboard focus: the shell becomes the first responder.
    pub keyboard: bool,
}

impl Geometry {
    /// Does a click at `(x, y)` go to the page under the shell?
    pub fn passes_through(&self, x: f64, y: f64) -> bool {
        !self.modal && self.pages.iter().any(|p| p.contains(x, y)) && !self.boxes.iter().any(|(b, _)| b.contains(x, y))
    }
}

struct Lifted {
    shell: Weak<WKWebView>,
    /// `None` until the first [`update`] draws the mask.
    geometry: Option<Geometry>,
    mask: Retained<CALayer>,
    bands: Retained<CAShapeLayer>,
    boxes: Retained<CAShapeLayer>,
    /// The responder that had the keyboard before an overlay took it, given it back on [`lower`].
    restore: Option<Weak<NSResponder>>,
}

thread_local! {
    static LIFTED: RefCell<Vec<Lifted>> = const { RefCell::new(Vec::new()) };
}

fn is(entry: &Lifted, view: &NSView) -> bool {
    entry.shell.load().is_some_and(|s| std::ptr::eq::<NSView>(&**s, view))
}

/// Lift `shell` above its window's pages. `false` when it cannot be (a class that must not be swapped, no superview
/// or layer): the caller falls back to snapshots.
pub fn lift(shell: &WKWebView, geometry: Geometry, override_hit_test: bool) -> bool {
    let (Some(_), Some(layer)) = (unsafe { shell.superview() }, shell.layer()) else { return false };
    if override_hit_test && !install_hit_test(shell) {
        return false;
    }
    LIFTED.with_borrow_mut(|all| {
        all.retain(|e| e.shell.load().is_some());
        if !all.iter().any(|e| is(e, shell)) {
            let (mask, bands, boxes) = (CALayer::new(), CAShapeLayer::new(), CAShapeLayer::new());
            mask.addSublayer(&bands);
            mask.addSublayer(&boxes);
            // SAFETY: `mask` is a fresh layer with no superlayer, as a mask must be, and is used only as this mask.
            unsafe { layer.setMask(Some(&mask)) };
            all.push(Lifted { shell: Weak::from(shell), geometry: None, mask, bands, boxes, restore: None });
        }
    });
    update(shell, geometry);
    true
}

/// New geometry for a lifted shell (overlays moved, a page moved, opened or closed). Restacks too: a page container
/// attached or a glass layer installed while lifted lands above the shell until then.
pub fn update(shell: &WKWebView, geometry: Geometry) {
    let found = LIFTED.with_borrow_mut(|all| {
        let Some(e) = all.iter_mut().find(|e| is(e, shell)) else { return false };
        if e.geometry.as_ref() == Some(&geometry) {
            return true;
        }
        draw_mask(shell, e, &geometry);
        if geometry.keyboard && !crate::macos::has_keyboard_focus(shell) {
            let current = shell.window().and_then(|w| w.firstResponder());
            if let Some(r) = current.filter(|r| !r.downcast_ref::<NSView>().is_some_and(|v| v.isDescendantOf(shell))) {
                e.restore = Some(Weak::from_retained(&r));
            }
            crate::macos::focus_webview(shell);
        }
        e.geometry = Some(geometry);
        true
    });
    if found {
        restack(shell, true);
    }
}

/// Put `shell` back under its pages, drop its mask and give the keyboard back to the page that had it.
pub fn lower(shell: &WKWebView) {
    let Some(entry) = LIFTED.with_borrow_mut(|all| all.iter().position(|e| is(e, shell)).map(|i| all.swap_remove(i))) else { return };
    if let Some(layer) = shell.layer() {
        // SAFETY: clearing a mask is always valid.
        unsafe { layer.setMask(None) };
    }
    restack(shell, false);
    if crate::macos::has_keyboard_focus(shell) {
        if let (Some(r), Some(window)) = (entry.restore.and_then(|w| w.load()), shell.window()) {
            let in_window = r.downcast_ref::<NSView>().is_none_or(|v| v.window().is_some_and(|w| w == window));
            if in_window {
                let _: bool = unsafe { msg_send![&*window, makeFirstResponder: &*r] };
            }
        }
    }
}

/// After a page container was added to `parent`: keep it under a lifted shell there.
pub fn restack_parent(parent: &NSView) {
    let shells: Vec<Retained<WKWebView>> = LIFTED.with_borrow(|all| all.iter().filter_map(|e| e.shell.load()).collect());
    for shell in shells {
        if unsafe { shell.superview() }.is_some_and(|p| &*p == parent) {
            restack(&shell, true);
        }
    }
}

fn is_page(view: &NSView) -> bool {
    view.identifier().is_some_and(|id| id.isEqualToString(ns_string!(PAGE_ID)))
}

/// Inspect the actual sibling order and mask in the desktop rehearsal, including split panes.
/// None means an incomplete transition or a missing view.
#[cfg(feature = "desktop-rehearsal")]
pub fn rehearsal_overlay(shell: &WKWebView) -> Option<bool> {
    // SAFETY: read the parent on the window's main thread without changing the view tree.
    let views = unsafe { shell.superview() }?.subviews();
    let shell_index = views.iter().position(|v| std::ptr::eq::<NSView>(&*v, &**shell))?;
    let page_index = views.iter().position(|v| is_page(&v))?;
    let mask = shell.layer()?.mask();
    if shell_index < page_index {
        return mask.is_none().then_some(false);
    }
    // A shell between the two pages would cover only one side of a split.
    if views.iter().skip(shell_index + 1).any(|v| is_page(&v)) {
        return None;
    }
    let mask = mask?;
    LIFTED.with_borrow(|all| {
        let entry = all.iter().find(|e| is(e, shell))?;
        let g = entry.geometry.as_ref()?;
        if g.pages.is_empty() || g.pages.len() != views.iter().filter(|v| is_page(v)).count() {
            return None;
        }
        let path = entry.boxes.path()?;
        if !std::ptr::eq(&*mask, &*entry.mask) || !g.modal || !g.keyboard {
            return None;
        }
        let overlap = g.pages.iter().all(|page| {
            g.boxes.iter().any(|(b, _)| {
                let x = (b.x.max(page.x) + b.right().min(page.right())) / 2.0;
                let y = (b.y.max(page.y) + b.bottom().min(page.bottom())) / 2.0;
                if !page.contains(x, y) || !b.contains(x, y) {
                    return false;
                }
                let point = CGPoint::new(x, if shell.isFlipped() { y } else { shell.bounds().size.height - y });
                // SAFETY: the layer's retained path is live and a null transform means identity.
                unsafe { objc2_core_graphics::CGPath::contains_point(Some(&path), std::ptr::null(), point, false) }
            })
        });
        overlap.then_some(true)
    })
}

/// Order the shell's siblings: everything else (vibrancy, glass) first, then the pages and the shell, the shell last
/// when lifted and below the pages when not. Relative order within each group is kept. Nothing moves when the order
/// is already right.
fn restack(shell: &WKWebView, lifted: bool) {
    let Some(parent) = (unsafe { shell.superview() }) else { return };
    let views = parent.subviews();
    let current: Vec<*const NSView> = views.iter().map(|v| Retained::as_ptr(&v)).collect();
    let shell_ptr: *const NSView = &**shell;
    let group = |v: &NSView| -> u8 {
        if std::ptr::eq(v, shell_ptr) {
            if lifted { 2 } else { 1 }
        } else if is_page(v) {
            if lifted { 1 } else { 2 }
        } else {
            0
        }
    };
    let mut order: Vec<(u8, usize, *const NSView)> = views.iter().enumerate().map(|(i, v)| (group(&v), i, Retained::as_ptr(&v))).collect();
    order.sort_by_key(|&(g, i, _)| (g, i));
    let order: Vec<*const NSView> = order.into_iter().map(|(_, _, p)| p).collect();
    if order != current {
        reorder(&parent, &order);
    }
}

/// Put one page above the window's other pages, in place. What lies above the pages (a lifted shell) stays there.
pub fn page_to_front(page: &NSView) {
    let Some(parent) = (unsafe { page.superview() }) else { return };
    let views = parent.subviews();
    let current: Vec<*const NSView> = views.iter().map(|v| Retained::as_ptr(&v)).collect();
    let Some(last) = views.iter().enumerate().filter(|(_, v)| is_page(v)).map(|(i, _)| i).last() else { return };
    let me: *const NSView = page;
    let Some(at) = current.iter().position(|&p| std::ptr::eq(p, me)).filter(|&at| at < last) else { return };
    let mut order = current;
    let page = order.remove(at);
    order.insert(last, page);
    reorder(&parent, &order);
}

/// Sort `parent`'s subviews into `order` without any of them leaving the window.
fn reorder(parent: &NSView, order: &Vec<*const NSView>) {
    unsafe extern "C-unwind" fn by_order(a: NonNull<NSView>, b: NonNull<NSView>, ctx: *mut c_void) -> NSComparisonResult {
        // SAFETY: `ctx` is the `order` vector below, alive for the whole (synchronous) sort.
        let order = unsafe { &*(ctx as *const Vec<*const NSView>) };
        let at = |p: NonNull<NSView>| order.iter().position(|&q| std::ptr::eq(q, p.as_ptr())).unwrap_or(usize::MAX);
        match at(a).cmp(&at(b)) {
            std::cmp::Ordering::Less => NSComparisonResult::Ascending,
            std::cmp::Ordering::Equal => NSComparisonResult::Same,
            std::cmp::Ordering::Greater => NSComparisonResult::Descending,
        }
    }
    // SAFETY: the comparator only reads `order`, which outlives the call; the sort reorders `parent`'s subviews in
    // place, on the main thread (we hold views, which are main-thread only).
    unsafe { parent.sortSubviewsUsingFunction_context(by_order, std::ptr::from_ref(order) as *mut c_void) };
}

/// The mask: the shell outside the pages (disjoint bands) plus the overlay boxes, two shape layers composited in one
/// mask layer so overlapping paths can never cancel each other out.
fn draw_mask(shell: &WKWebView, e: &Lifted, g: &Geometry) {
    let bounds = shell.bounds();
    let (w, h, flipped) = (bounds.size.width, bounds.size.height, shell.isFlipped());
    let rect = |r: &Rect| {
        let y = if flipped { r.y } else { h - r.y - r.h };
        CGRect::new(CGPoint::new(r.x, y), CGSize::new(r.w, r.h))
    };
    // Generous outer bounds, so a resize before the next update never leaves an unmasked strip.
    let outer = Rect { x: -w, y: -h, w: 3.0 * w, h: 3.0 * h };
    let bands = CGMutablePath::new();
    for band in crate::occlusion::subtract(outer, &g.pages) {
        // SAFETY: a valid mutable path and a null transform.
        unsafe { CGMutablePath::add_rect(Some(&bands), std::ptr::null(), rect(&band)) };
    }
    let boxes = CGMutablePath::new();
    for (b, radius) in g.boxes.iter().filter(|(b, _)| b.w > 0.0 && b.h > 0.0) {
        let r = radius.clamp(0.0, b.w.min(b.h) / 2.0);
        // SAFETY: as above; the corner fits the box, as CoreGraphics requires.
        unsafe { CGMutablePath::add_rounded_rect(Some(&boxes), std::ptr::null(), rect(b), r, r) };
    }
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    e.mask.setFrame(bounds);
    for (layer, path) in [(&e.bands, &bands), (&e.boxes, &boxes)] {
        layer.setFrame(bounds);
        layer.setPath(Some(&**path));
    }
    CATransaction::commit();
}

/// Swap `shell`'s class for the runtime subclass with the `hitTest:` override (once; later calls see it there).
fn install_hit_test(shell: &WKWebView) -> bool {
    let obj: &AnyObject = shell.as_ref();
    let cls = obj.class();
    let Ok(name) = cls.name().to_str() else { return false };
    if name.starts_with(CLASS_PREFIX) {
        return true;
    }
    // Key-value observing already swapped the class for a dynamic subclass; swapping again would break it.
    if name.starts_with("NSKVONotifying_") {
        return false;
    }
    let Ok(sub_name) = CString::new(format!("{CLASS_PREFIX}{name}")) else { return false };
    let sub = match AnyClass::get(&sub_name) {
        Some(sub) => sub,
        None => {
            let Some(mut builder) = ClassBuilder::new(&sub_name, cls) else { return false };
            // SAFETY: `hitTest:` takes an `NSPoint` and returns an unretained view, as `hit_test` does.
            unsafe { builder.add_method(sel!(hitTest:), hit_test as unsafe extern "C-unwind" fn(_, _, _) -> _) };
            builder.register()
        }
    };
    // SAFETY: `sub` is a subclass of the object's own class that adds one method and no instance variables, so the
    // object's layout is unchanged.
    unsafe { AnyObject::set_class(obj, sub) };
    true
}

/// `-[MiniLifted_* hitTest:]`. `point` is in the superview's coordinates.
unsafe extern "C-unwind" fn hit_test(this: &NSView, _cmd: Sel, point: NSPoint) -> *mut NSView {
    if passes_through(this, point) {
        return std::ptr::null_mut();
    }
    let Some(original) = original_class(this) else { return std::ptr::null_mut() };
    // SAFETY: the original class implements `hitTest:` (every `NSView` does) with this signature.
    unsafe { msg_send![super(this, original), hitTest: point] }
}

/// The class our runtime subclass was made from. Walked up from the object's class rather than taken as its
/// superclass: anything that subclasses the object after the swap (key-value observing) would otherwise make
/// `super` land back on our own `hitTest:` forever.
fn original_class(this: &NSView) -> Option<&'static AnyClass> {
    let obj: &AnyObject = this.as_ref();
    let mut cls = obj.class();
    loop {
        if cls.name().to_bytes().starts_with(CLASS_PREFIX.as_bytes()) {
            return cls.superclass();
        }
        cls = cls.superclass()?;
    }
}

fn passes_through(this: &NSView, point: NSPoint) -> bool {
    LIFTED.with(|all| {
        // A hit test from inside our own mutation (none today) must not panic on the borrow.
        let Ok(all) = all.try_borrow() else { return false };
        let Some(e) = all.iter().find(|e| is(e, this)) else { return false };
        let p = this.convertPoint_fromView(point, unsafe { this.superview() }.as_deref());
        let y = if this.isFlipped() { p.y } else { this.bounds().size.height - p.y };
        e.geometry.as_ref().is_some_and(|g| g.passes_through(p.x, y))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn clicks_over_a_page_outside_every_box_go_to_the_page() {
        let g = Geometry { pages: vec![r(200.0, 0.0, 600.0, 500.0)], boxes: vec![(r(150.0, 40.0, 200.0, 100.0), 8.0)], ..Default::default() };
        assert!(g.passes_through(500.0, 300.0), "over the page, clear of the menu");
        assert!(!g.passes_through(250.0, 60.0), "the menu's part over the page is the shell's");
        assert!(!g.passes_through(160.0, 60.0), "the menu's part over the sidebar is the shell's");
        assert!(!g.passes_through(50.0, 300.0), "the sidebar itself is the shell's");
    }

    #[test]
    fn a_backdrop_keeps_every_click() {
        let g = Geometry { pages: vec![r(0.0, 0.0, 800.0, 600.0)], modal: true, ..Default::default() };
        assert!(!g.passes_through(400.0, 300.0));
    }

    #[test]
    fn with_no_pages_nothing_passes_through() {
        assert!(!Geometry::default().passes_through(10.0, 10.0));
    }
}
