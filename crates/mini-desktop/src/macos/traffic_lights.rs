//! Keep the native window buttons aligned before AppKit draws each resize.
use super::{LIGHTS_CENTRE_Y, LIGHTS_X, POP_LIGHTS_CENTRE_Y, POP_LIGHTS_X};
use crate::{geometry, ops::Bounds};
use objc2::rc::Retained;
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadOnly};
use objc2_app_kit::{
    NSWindow, NSWindowButton, NSWindowDidEndLiveResizeNotification,
    NSWindowDidExitFullScreenNotification, NSWindowDidResizeNotification, NSWindowStyleMask,
};
use objc2_foundation::{
    MainThreadMarker, NSNotification, NSNotificationCenter, NSObject, NSObjectProtocol, NSPoint,
    NSRect, NSSize,
};
use objc2_quartz_core::CATransaction;

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MiniTrafficLights"]
    #[ivars = bool]
    pub(crate) struct TrafficLights;

    unsafe impl NSObjectProtocol for TrafficLights {}

    impl TrafficLights {
        #[unsafe(method(miniResize:))]
        fn resize(&self, note: &NSNotification) {
            if let Some(win) = note.object().and_then(|obj| obj.downcast::<NSWindow>().ok()) {
                place(&win, *self.ivars());
            }
        }
    }
);

impl TrafficLights {
    // Tao may coalesce resize events or deliver them after a frame has drawn.
    // Observe the window directly, including the final same-size layout on mouse-up.
    pub(super) fn watch(win: &NSWindow, pop: bool) -> Retained<Self> {
        let this = Self::alloc(MainThreadMarker::from(win)).set_ivars(pop);
        // SAFETY: The selector takes one notification on the AppKit main thread.
        // The center holds a weak observer; WinCtx owns it for this window's lifetime.
        unsafe {
            let observer: Retained<Self> = msg_send![super(this), init];
            let center = NSNotificationCenter::defaultCenter();
            for name in [
                NSWindowDidResizeNotification,
                NSWindowDidEndLiveResizeNotification,
                NSWindowDidExitFullScreenNotification,
            ] {
                center.addObserver_selector_name_object(
                    &observer,
                    sel!(miniResize:),
                    Some(name),
                    Some(win),
                );
            }
            observer
        }
    }
}

pub(super) fn place(win: &NSWindow, pop: bool) {
    // In full screen the title bar lives in its own window.
    if win.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let (centre, x0) = if pop {
        (POP_LIGHTS_CENTRE_Y, POP_LIGHTS_X)
    } else {
        (LIGHTS_CENTRE_Y, LIGHTS_X)
    };
    let (Some(close), Some(mini), Some(zoom)) = (
        win.standardWindowButton(NSWindowButton::CloseButton),
        win.standardWindowButton(NSWindowButton::MiniaturizeButton),
        win.standardWindowButton(NSWindowButton::ZoomButton),
    ) else {
        return;
    };
    // SAFETY: plain view-hierarchy getters on the main thread.
    let Some(titlebar) = (unsafe { close.superview() }) else {
        return;
    };
    let Some(container) = (unsafe { titlebar.superview() }) else {
        return;
    };
    let Some(parent) = (unsafe { container.superview() }) else {
        return;
    };
    let bounds = parent.bounds();
    let bar = geometry::traffic_bar_frame(
        Bounds {
            x: bounds.origin.x,
            y: bounds.origin.y,
            w: bounds.size.width,
            h: bounds.size.height,
        },
        parent.isFlipped(),
        container.frame().size.height,
        centre,
    );
    let frame = NSRect::new(NSPoint::new(bar.x, bar.y), NSSize::new(bar.w, bar.h));

    CATransaction::begin();
    CATransaction::setDisableActions(true);
    if container.frame() != frame {
        container.setFrame(frame);
    }
    if titlebar.frame() != container.bounds() {
        titlebar.setFrame(container.bounds());
    }
    let buttons = [close, mini, zoom];
    let heights = buttons.each_ref().map(|button| button.frame().size.height);
    let bounds = titlebar.bounds();
    let origins = geometry::window_button_origins(
        bounds.size.height,
        titlebar.isFlipped(),
        heights,
        centre,
        x0,
    );
    for (button, (x, y)) in buttons.iter().zip(origins) {
        let origin = NSPoint::new(bounds.origin.x + x, bounds.origin.y + y);
        if button.frame().origin != origin {
            button.setFrameOrigin(origin);
        }
    }
    CATransaction::commit();
}

/// The desktop rehearsal runs on the main thread with a hidden Mini window.
/// Measure in window coordinates so a displaced ancestor also fails the check.
#[cfg(feature = "desktop-rehearsal")]
pub(super) fn check(win: &NSWindow) -> anyhow::Result<()> {
    let original = win.frame();
    let verify = || -> anyhow::Result<()> {
        win.displayIfNeeded();
        for (kind, left) in [
            (NSWindowButton::CloseButton, 20.0),
            (NSWindowButton::MiniaturizeButton, 40.0),
            (NSWindowButton::ZoomButton, 60.0),
        ] {
            let button = win
                .standardWindowButton(kind)
                .ok_or_else(|| anyhow::anyhow!("Missing window button at {left}"))?;
            let rect = button.convertRect_toView(button.bounds(), None);
            let top = win.frame().size.height - rect.origin.y - rect.size.height / 2.0;
            anyhow::ensure!(
                (rect.origin.x - left).abs() < 0.01 && (top - 25.0).abs() < 0.01,
                "Expected window button at ({left}, 25), got ({}, {top})",
                rect.origin.x
            );
        }
        Ok(())
    };
    for (dw, dh) in [(37.0, 0.0), (37.0, 29.0), (0.0, 29.0), (0.0, 0.0)] {
        let mut frame = original;
        frame.size.width += dw;
        frame.size.height += dh;
        win.setFrame_display(frame, true);
        verify()?;
    }
    // Simulate a final AppKit reset after the last size change.
    let close = win
        .standardWindowButton(NSWindowButton::CloseButton)
        .ok_or_else(|| anyhow::anyhow!("Missing close button"))?;
    close.setFrameOrigin(NSPoint::new(5.0, 2.0));
    // SAFETY: this notification's object is the resizing NSWindow.
    unsafe {
        NSNotificationCenter::defaultCenter()
            .postNotificationName_object(NSWindowDidEndLiveResizeNotification, Some(win));
    }
    verify()
}
