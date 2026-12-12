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
pub struct ChildContainer(Retained<NSView>);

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
        Self(container)
    }

    pub fn fit(&self, wk: &WKWebView) {
        wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    }

    /// Resize the parent only while WebKit owns a split layout inside it.
    pub fn place(&self, wk: &WKWebView, b: Bounds) {
        let Some(parent) = (unsafe { self.0.superview() }) else { return };
        let (x, y, w, h) = appkit_frame(b, parent.bounds().size.height, parent.isFlipped());
        // Disable CoreAnimation implicit animations so split-pane, sidebar, window, and Stage Manager
        // resizes move child WKWebViews in lockstep on the exact frame with zero 250ms lag.
        objc2_quartz_core::CATransaction::begin();
        objc2_quartz_core::CATransaction::setDisableActions(true);
        self.0.setFrame(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)));
        if self.0.subviews().count() == 1 {
            wk.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w, h)));
        }
        objc2_quartz_core::CATransaction::commit();
    }

    /// Round the bottom two corners only (logical points; 0 is square). The layer keeps `masksToBounds`, so the
    /// page is clipped to the rounded shape; `maskedCorners` limits the radius to the bottom edge.
    #[allow(dead_code)]
    pub fn set_bottom_radius(&self, radius: f64) {
        let radius = if radius.is_finite() { radius.max(0.0) } else { 0.0 };
        // SAFETY: CALayer setters on the main thread, only when the container has a layer.
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*self.0, layer];
            let Some(layer) = layer else { return };
            // The container's own flip decides which edge is "bottom": an unflipped (AppKit default) layer has its
            // minY at the visual bottom (kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner = 1 | 2); a flipped one
            // has it at the top, so the bottom corners are MinXMaxY | MaxXMaxY = 4 | 8.
            let mask: usize = if self.0.isFlipped() { BOTTOM_CORNERS_FLIPPED } else { BOTTOM_CORNERS };
            let _: () = msg_send![&*layer, setMaskedCorners: mask];
            // The continuous curve is the one macOS windows and controls use: it eases into the straight edge
            // instead of meeting it at the end of a circular arc.
            let _: () = msg_send![&*layer, setCornerCurve: objc2_quartz_core::kCACornerCurveContinuous];
            let _: () = msg_send![&*layer, setCornerRadius: radius];
            let _: () = msg_send![&*layer, setMasksToBounds: true];
        }
    }

    pub fn set_visible(&self, visible: bool) {
        self.0.setHidden(!visible);
    }
}

impl wry::raw_window_handle::HasWindowHandle for ChildContainer {
    fn window_handle(&self) -> Result<wry::raw_window_handle::WindowHandle<'_>, wry::raw_window_handle::HandleError> {
        use wry::raw_window_handle::{AppKitWindowHandle, RawWindowHandle, WindowHandle};
        let view = std::ptr::NonNull::from(&*self.0).cast();
        // SAFETY: the handle borrows self, which retains the NSView on the main thread.
        Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::AppKit(AppKitWindowHandle::new(view))) })
    }
}

impl Drop for ChildContainer {
    fn drop(&mut self) {
        self.0.removeFromSuperview();
    }
}
