//! Native clipping container shared with the isolated WKWebView lifecycle smoke check.

use crate::{geometry::appkit_frame, ops::Bounds};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{msg_send, sel, MainThreadOnly};
use objc2_app_kit::{NSAutoresizingMaskOptions, NSUserInterfaceItemIdentification, NSView};
use objc2_foundation::{MainThreadMarker, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString};
use objc2_web_kit::WKWebView;

/// Each page owns a clipped sibling space for WebKit's docked inspector.
pub struct ChildContainer {
    view: Retained<NSView>,
    #[allow(dead_code)]
    slide_held: std::cell::Cell<bool>,
}

impl ChildContainer {
    /// Mount the clipping view first and give Wry this handle as its parent. A live WKWebView
    /// must not be removed from one parent just to be mounted in another: AppKit observes that change.
    pub fn new(parent: &NSView, bounds: Bounds, shown: bool, identifier: &NSString) -> Self {
        let mtm = MainThreadMarker::from(parent);
        let (x, y, w, h) = appkit_frame(bounds, parent.bounds().size.height, parent.isFlipped());
        let container = NSView::initWithFrame(NSView::alloc(mtm), NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)));
        // SAFETY: these are AppKit view/layer setters on the main thread; the newer clipping selector is checked.
        unsafe {
            if container.respondsToSelector(sel!(setClipsToBounds:)) {
                let _: () = msg_send![&*container, setClipsToBounds: true];
            }
            container.setWantsLayer(true);
            let layer: Option<Retained<AnyObject>> = msg_send![&*container, layer];
            if let Some(layer) = layer {
                let _: () = msg_send![&*layer, setMasksToBounds: true];
                let _: () = msg_send![&*layer, setOpaque: true];
            }
        }
        container.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
        container.setIdentifier(Some(identifier));
        container.setHidden(!shown);
        parent.addSubview(&container);
        Self { view: container, slide_held: std::cell::Cell::new(false) }
    }

    #[allow(dead_code)]
    pub fn view(&self) -> &NSView {
        &self.view
    }

    pub fn fit(&self, wk: &WKWebView) {
        wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    }

    /// Resize the parent only while WebKit owns a split layout inside it.
    pub fn place(&self, wk: &WKWebView, b: Bounds) {
        let Some(parent) = (unsafe { self.view.superview() }) else { return };
        let (x, y, w, h) = appkit_frame(b, parent.bounds().size.height, parent.isFlipped());
        // Disable CoreAnimation implicit animations so split-pane, sidebar, window, and Stage Manager
        // resizes move child WKWebViews in lockstep on the exact frame with zero 250ms lag.
        objc2_quartz_core::CATransaction::begin();
        objc2_quartz_core::CATransaction::setDisableActions(true);
        if self.slide_held.replace(false) {
            self.clear_slide_layer();
        }
        self.view.setFrame(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)));
        if self.view.subviews().count() == 1 {
            let wf = wk.frame();
            if wf.origin.x.abs() >= 0.01 || wf.origin.y.abs() >= 0.01 || (wf.size.width - w).abs() >= 0.01 || (wf.size.height - h).abs() >= 0.01 {
                wk.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w, h)));
                wk.layoutSubtreeIfNeeded();
            }
        }
        objc2_quartz_core::CATransaction::commit();
    }

    /// Remove any held GPU sidebar slide animations on this container's CALayer.
    #[allow(dead_code)]
    fn clear_slide_layer(&self) {
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*self.view, layer];
            if let Some(layer) = layer {
                for key_str in ["mini.sidebar.slide", "mini.sidebar.slide.pos", "mini.sidebar.slide.bx", "mini.sidebar.slide.bw"] {
                    let key = NSString::from_str(key_str);
                    let _: () = msg_send![&*layer, removeAnimationForKey: &*key];
                }
            }
        }
    }

    /// Animate this page's CALayer evenly around its center (`position.x`, `bounds.origin.x`,
    /// `bounds.size.width`) purely on the GPU compositor without resizing the WKWebView during
    /// the transition. `from_dx`/`to_dx` are the left-edge sidebar inset deltas (`>= 0`).
    #[allow(dead_code)]
    pub fn animate_slide_x(&self, from_dx: f64, to_dx: f64, duration_ms: f64, hold: bool) {
        use objc2::runtime::AnyClass;
        self.slide_held.set(hold);
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*self.view, layer];
            let Some(layer) = layer else { return };
            let Some(anim_cls) = AnyClass::get(c"CABasicAnimation") else { return };
            let Some(num_cls) = AnyClass::get(c"NSNumber") else { return };

            let bounds: NSRect = msg_send![&*layer, bounds];
            let pos: NSPoint = msg_send![&*layer, position];
            let anchor: NSPoint = msg_send![&*layer, anchorPoint];
            let bw = bounds.size.width;
            if bw <= 2.0 { return; }

            let max_d = (bw - 1.0).max(0.0);
            let from_d = from_dx.clamp(0.0, max_d);
            let to_d = to_dx.clamp(0.0, max_d);
            let dur = (duration_ms / 1000.0).max(0.001);
            // Exact match with CSS SLIDE_EASING = cubic-bezier(.2, .9, .2, 1).
            let timing = objc2_quartz_core::CAMediaTimingFunction::functionWithControlPoints(0.2, 0.9, 0.2, 1.0);
            let forwards = NSString::from_str("forwards");

            let add_prop = |key_path_str: &str, anim_key_str: &str, from_v: f64, to_v: f64| {
                let key_path = NSString::from_str(key_path_str);
                let anim: Option<Retained<AnyObject>> = msg_send![anim_cls, animationWithKeyPath: &*key_path];
                let Some(anim) = anim else { return };
                let fv: Retained<AnyObject> = msg_send![num_cls, numberWithDouble: from_v];
                let tv: Retained<AnyObject> = msg_send![num_cls, numberWithDouble: to_v];
                let _: () = msg_send![&*anim, setFromValue: &*fv];
                let _: () = msg_send![&*anim, setToValue: &*tv];
                let _: () = msg_send![&*anim, setDuration: dur];
                let _: () = msg_send![&*anim, setTimingFunction: &*timing];
                if hold {
                    let _: () = msg_send![&*anim, setFillMode: &*forwards];
                    let _: () = msg_send![&*anim, setRemovedOnCompletion: false];
                } else {
                    let _: () = msg_send![&*anim, setRemovedOnCompletion: true];
                }
                let anim_key = NSString::from_str(anim_key_str);
                let _: () = msg_send![&*layer, addAnimation: &*anim, forKey: &*anim_key];
            };

            objc2_quartz_core::CATransaction::begin();
            add_prop("position.x", "mini.sidebar.slide.pos", pos.x + (1.0 - anchor.x) * from_d, pos.x + (1.0 - anchor.x) * to_d);
            add_prop("bounds.origin.x", "mini.sidebar.slide.bx", bounds.origin.x + 0.5 * from_d, bounds.origin.x + 0.5 * to_d);
            add_prop("bounds.size.width", "mini.sidebar.slide.bw", (bw - from_d).max(1.0), (bw - to_d).max(1.0));
            objc2_quartz_core::CATransaction::commit();
        }
    }

    /// Round the corners that meet a round corner of the page card, and no other.
    #[allow(dead_code)] // the lifecycle example shares this file but never rounds corners
    pub fn set_corners(&self, corners: crate::geometry::PageCorners) {
        // SAFETY: a layer read on the main thread.
        let layer: Option<Retained<AnyObject>> = unsafe { msg_send![&*self.view, layer] };
        if let Some(layer) = layer {
            round_layer(&layer, corners);
        }
    }

    pub fn set_visible(&self, visible: bool) {
        objc2_quartz_core::CATransaction::begin();
        objc2_quartz_core::CATransaction::setDisableActions(true);
        self.view.setHidden(!visible);
        objc2_quartz_core::CATransaction::commit();
    }

    /// Ensure the child `WKWebView` matches the container's current bounds and commits layout immediately
    /// when revealed from hidden state, avoiding stale or misaligned tiles on first paint.
    pub fn sync_layout(&self, wk: &WKWebView) {
        let sz = self.view.bounds().size;
        if sz.width < 1.0 || sz.height < 1.0 {
            return;
        }
        objc2_quartz_core::CATransaction::begin();
        objc2_quartz_core::CATransaction::setDisableActions(true);
        if self.view.subviews().count() == 1 {
            let wf = wk.frame();
            if wf.origin.x.abs() >= 0.01 || wf.origin.y.abs() >= 0.01 || (wf.size.width - sz.width).abs() >= 0.01 || (wf.size.height - sz.height).abs() >= 0.01 {
                wk.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), sz));
            }
        }
        wk.setNeedsLayout(true);
        wk.layoutSubtreeIfNeeded();
        objc2_quartz_core::CATransaction::commit();
    }
}

/// Clip a page's layer to `corners` (WebKit's container and the built-in Chromium's own layer). The curve is the circular one the
/// shell's CSS draws the card with, so the two edges are one line. A square layer is marked opaque, so WindowServer can cull the
/// vibrancy behind the page; a round one is not, or its corners would be drawn black.
#[allow(dead_code)]
pub fn round_layer(layer: &AnyObject, corners: crate::geometry::PageCorners) {
    objc2_quartz_core::CATransaction::begin();
    objc2_quartz_core::CATransaction::setDisableActions(true);
    // SAFETY: CALayer getters and setters on the main thread, with the types CALayer declares.
    unsafe {
        let square = corners.square();
        let _: () = msg_send![layer, setOpaque: square];
        if !square {
            let flipped: bool = msg_send![layer, contentsAreFlipped];
            let _: () = msg_send![layer, setMaskedCorners: corners.layer_mask(flipped)];
        }
        let _: () = msg_send![layer, setCornerRadius: if square { 0.0 } else { corners.radius }];
        let _: () = msg_send![layer, setMasksToBounds: true];
    }
    objc2_quartz_core::CATransaction::commit();
}

impl wry::raw_window_handle::HasWindowHandle for ChildContainer {
    fn window_handle(&self) -> Result<wry::raw_window_handle::WindowHandle<'_>, wry::raw_window_handle::HandleError> {
        use wry::raw_window_handle::{AppKitWindowHandle, RawWindowHandle, WindowHandle};
        let view = std::ptr::NonNull::from(&*self.view).cast();
        // SAFETY: the handle borrows self, which retains the NSView on the main thread.
        Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::AppKit(AppKitWindowHandle::new(view))) })
    }
}

impl Drop for ChildContainer {
    fn drop(&mut self) {
        self.view.removeFromSuperview();
    }
}
