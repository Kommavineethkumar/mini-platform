//! Native clipping container shared with the isolated WKWebView lifecycle smoke check.

use crate::{geometry::appkit_frame, ops::Bounds};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{msg_send, sel, MainThreadOnly};
use objc2_app_kit::{NSAutoresizingMaskOptions, NSUserInterfaceItemIdentification, NSView};
use objc2_foundation::{MainThreadMarker, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString};
use objc2_web_kit::WKWebView;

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
        self.0.setFrame(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)));
        if self.0.subviews().count() == 1 {
            wk.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w, h)));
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
