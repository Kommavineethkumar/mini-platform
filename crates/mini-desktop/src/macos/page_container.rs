//! Native clipping container shared with the isolated WKWebView lifecycle smoke check.

use crate::{geometry::appkit_frame, ops::Bounds};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{msg_send, sel, MainThreadOnly};
use objc2_app_kit::{NSAutoresizingMaskOptions, NSUserInterfaceItemIdentification, NSView};
use objc2_foundation::{MainThreadMarker, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString};
use objc2_web_kit::WKWebView;

/// `CACCornerMask` of the bottom corners in an unflipped layer (MinX|MaxX at minY).
#[allow(dead_code)] // the lifecycle example shares this file but never rounds corners
const BOTTOM_CORNERS: usize = 0b0011;
/// The same for a flipped view, where the bottom is maxY.
#[allow(dead_code)]
const BOTTOM_CORNERS_FLIPPED: usize = 0b1100;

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
            }
        }
        container.setIdentifier(Some(identifier));
        container.setHidden(!shown);
        parent.addSubview(&container);
        Self { view: container, slide_held: std::cell::Cell::new(false) }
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
            wk.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w, h)));
        }
        objc2_quartz_core::CATransaction::commit();
    }

    /// Remove any held GPU sidebar slide animation on this container's CALayer.
    #[allow(dead_code)]
    fn clear_slide_layer(&self) {
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*self.view, layer];
            if let Some(layer) = layer {
                let key = NSString::from_str("mini.sidebar.slide");
                let _: () = msg_send![&*layer, removeAnimationForKey: &*key];
            }
        }
    }

    /// Animate this page's CALayer horizontally (`transform.translation.x`) purely on the GPU
    /// compositor without resizing the WKWebView during the transition.
    #[allow(dead_code)]
    pub fn animate_slide_x(&self, from_dx: f64, to_dx: f64, duration_ms: f64, hold: bool) {
        use objc2::runtime::AnyClass;
        self.slide_held.set(hold);
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*self.view, layer];
            let Some(layer) = layer else { return };
            let Some(anim_cls) = AnyClass::get(c"CABasicAnimation") else { return };
            let Some(num_cls) = AnyClass::get(c"NSNumber") else { return };
            let Some(tf_cls) = AnyClass::get(c"CAMediaTimingFunction") else { return };

            let key_path = NSString::from_str("transform.translation.x");
            let anim: Option<Retained<AnyObject>> = msg_send![anim_cls, animationWithKeyPath: &*key_path];
            let Some(anim) = anim else { return };

            let from_val: Retained<AnyObject> = msg_send![num_cls, numberWithDouble: from_dx];
            let to_val: Retained<AnyObject> = msg_send![num_cls, numberWithDouble: to_dx];
            let _: () = msg_send![&*anim, setFromValue: &*from_val];
            let _: () = msg_send![&*anim, setToValue: &*to_val];
            let _: () = msg_send![&*anim, setDuration: (duration_ms / 1000.0).max(0.001)];

            // Exact match with CSS SLIDE_EASING = cubic-bezier(.2, .9, .2, 1).
            let timing: Option<Retained<AnyObject>> = msg_send![
                tf_cls,
                functionWithControlPoints: 0.2_f32, 0.9_f32, 0.2_f32, 1.0_f32
            ];
            if let Some(timing) = timing {
                let _: () = msg_send![&*anim, setTimingFunction: &*timing];
            }
            if hold {
                let forwards = NSString::from_str("forwards");
                let _: () = msg_send![&*anim, setFillMode: &*forwards];
                let _: () = msg_send![&*anim, setRemovedOnCompletion: false];
            } else {
                let _: () = msg_send![&*anim, setRemovedOnCompletion: true];
            }

            let anim_key = NSString::from_str("mini.sidebar.slide");
            let _: () = msg_send![&*layer, addAnimation: &*anim, forKey: &*anim_key];
        }
    }

    /// Round the bottom two corners only (logical points; 0 is square). The layer keeps `masksToBounds`, so the
    /// page is clipped to the rounded shape; `maskedCorners` limits the radius to the bottom edge.
    #[allow(dead_code)]
    pub fn set_bottom_radius(&self, radius: f64) {
        let radius = if radius.is_finite() { radius.max(0.0) } else { 0.0 };
        // SAFETY: CALayer setters on the main thread, only when the container has a layer.
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*self.view, layer];
            let Some(layer) = layer else { return };
            // The container's own flip decides which edge is "bottom": an unflipped (AppKit default) layer has its
            // minY at the visual bottom (kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner = 1 | 2); a flipped one
            // has it at the top, so the bottom corners are MinXMaxY | MaxXMaxY = 4 | 8.
            let mask: usize = if self.view.isFlipped() { BOTTOM_CORNERS_FLIPPED } else { BOTTOM_CORNERS };
            let _: () = msg_send![&*layer, setMaskedCorners: mask];
            // The continuous curve is the one macOS windows and controls use: it eases into the straight edge
            // instead of meeting it at the end of a circular arc.
            let _: () = msg_send![&*layer, setCornerCurve: objc2_quartz_core::kCACornerCurveContinuous];
            let _: () = msg_send![&*layer, setCornerRadius: radius];
            let _: () = msg_send![&*layer, setMasksToBounds: true];
        }
    }

    pub fn set_visible(&self, visible: bool) {
        self.view.setHidden(!visible);
    }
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
