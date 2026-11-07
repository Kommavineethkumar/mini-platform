//! The macOS menu bar, built directly with `NSMenu` (tao 0.37 has no menu API, and muda would add a
//! dependency tree for what is a screenful of code).
//!
//! Standard items (Hide, Undo, Copy, Minimize, …) use the usual first-responder selectors, so they act on
//! whatever has focus: the shell webview or a browser tab. Mini's own items (Settings, Toggle Sidebar,
//! Reload, Quit) go to a small Objective-C target that posts a [`UserEvent`] to the event loop.

use crate::app::{MenuAction, UserEvent};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Sel};
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadOnly};
use objc2_app_kit::{NSApplication, NSEventModifierFlags, NSMenu, NSMenuItem};
use objc2_foundation::{MainThreadMarker, NSObject, NSObjectProtocol, NSString};
use tao::event_loop::EventLoopProxy;

pub struct TargetIvars {
    proxy: EventLoopProxy<UserEvent>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MiniMenuTarget"]
    #[ivars = TargetIvars]
    pub struct MenuTarget;

    unsafe impl NSObjectProtocol for MenuTarget {}

    impl MenuTarget {
        #[unsafe(method(miniSettings:))]
        fn settings(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Settings));
        }

        #[unsafe(method(miniToggleSidebar:))]
        fn toggle_sidebar(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::ToggleSidebar));
        }

        #[unsafe(method(miniReload:))]
        fn reload(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Reload));
        }

        #[unsafe(method(miniQuit:))]
        fn quit(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Quit);
        }
    }
);

impl MenuTarget {
    fn new(mtm: MainThreadMarker, proxy: EventLoopProxy<UserEvent>) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(TargetIvars { proxy });
        unsafe { msg_send![super(this), init] }
    }

    fn post(&self, event: UserEvent) {
        let _ = self.ivars().proxy.send_event(event);
    }
}

fn item(
    mtm: MainThreadMarker,
    title: &str,
    action: Option<Sel>,
    key: &str,
    mods: NSEventModifierFlags,
    target: Option<&AnyObject>,
) -> Retained<NSMenuItem> {
    let it = unsafe { NSMenuItem::initWithTitle_action_keyEquivalent(NSMenuItem::alloc(mtm), &NSString::from_str(title), action, &NSString::from_str(key)) };
    if !key.is_empty() {
        it.setKeyEquivalentModifierMask(mods);
    }
    if let Some(t) = target {
        unsafe { it.setTarget(Some(t)) };
    }
    it
}

fn submenu(mtm: MainThreadMarker, title: &str, items: &[Retained<NSMenuItem>]) -> (Retained<NSMenuItem>, Retained<NSMenu>) {
    let menu = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(title));
    for it in items {
        menu.addItem(it);
    }
    let top = NSMenuItem::new(mtm);
    top.setSubmenu(Some(&menu));
    (top, menu)
}

/// Install the menu bar. The returned target must stay alive as long as the menu is in use.
pub fn install(mtm: MainThreadMarker, proxy: EventLoopProxy<UserEvent>, app_name: &str, dev: bool) -> Retained<MenuTarget> {
    let target = MenuTarget::new(mtm, proxy);
    // Menu items hold their target weakly; `Retained<MenuTarget>` deref to NSObject.
    let t: &AnyObject = &target;
    let cmd = NSEventModifierFlags::Command;
    let none = NSEventModifierFlags::empty();
    let sep = || NSMenuItem::separatorItem(mtm);

    // Mini
    let app_items = [
        item(mtm, &format!("About {app_name}"), Some(sel!(orderFrontStandardAboutPanel:)), "", none, None),
        sep(),
        item(mtm, "Settings…", Some(sel!(miniSettings:)), ",", cmd, Some(t)),
        sep(),
        item(mtm, &format!("Hide {app_name}"), Some(sel!(hide:)), "h", cmd, None),
        item(mtm, "Hide Others", Some(sel!(hideOtherApplications:)), "h", cmd | NSEventModifierFlags::Option, None),
        item(mtm, "Show All", Some(sel!(unhideAllApplications:)), "", none, None),
        sep(),
        item(mtm, &format!("Quit {app_name}"), Some(sel!(miniQuit:)), "q", cmd, Some(t)),
    ];
    let (app_top, _app_menu) = submenu(mtm, app_name, &app_items);

    // Edit
    let edit_items = [
        item(mtm, "Undo", Some(sel!(undo:)), "z", cmd, None),
        item(mtm, "Redo", Some(sel!(redo:)), "z", cmd | NSEventModifierFlags::Shift, None),
        sep(),
        item(mtm, "Cut", Some(sel!(cut:)), "x", cmd, None),
        item(mtm, "Copy", Some(sel!(copy:)), "c", cmd, None),
        item(mtm, "Paste", Some(sel!(paste:)), "v", cmd, None),
        item(mtm, "Select All", Some(sel!(selectAll:)), "a", cmd, None),
    ];
    let (edit_top, _edit_menu) = submenu(mtm, "Edit", &edit_items);

    // View
    let mut view_items = Vec::new();
    if dev {
        view_items.push(item(mtm, "Reload", Some(sel!(miniReload:)), "r", cmd, Some(t)));
        view_items.push(sep());
    }
    view_items.push(item(mtm, "Toggle Sidebar", Some(sel!(miniToggleSidebar:)), "\\", cmd, Some(t)));
    view_items.push(item(mtm, "Enter Full Screen", Some(sel!(toggleFullScreen:)), "f", cmd | NSEventModifierFlags::Control, None));
    let (view_top, _view_menu) = submenu(mtm, "View", &view_items);

    // Window
    let window_items = [
        item(mtm, "Minimize", Some(sel!(performMiniaturize:)), "m", cmd, None),
        item(mtm, "Zoom", Some(sel!(performZoom:)), "", none, None),
    ];
    let (window_top, window_menu) = submenu(mtm, "Window", &window_items);

    let bar = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(""));
    for top in [&app_top, &edit_top, &view_top, &window_top] {
        bar.addItem(top);
    }
    let app = NSApplication::sharedApplication(mtm);
    app.setMainMenu(Some(&bar));
    app.setWindowsMenu(Some(&window_menu));
    target
}

// ---------------------------------------------------------------- window chrome, page frames, snapshots

use crate::geometry::{self, appkit_frame, from_appkit_frame};
use crate::ipc::Appearance;
use crate::ops::Bounds;
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSAutoresizingMaskOptions, NSBitmapImageFileType,
    NSBitmapImageRep, NSImage, NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindow,
    NSWindowButton, NSWindowOrderingMode, NSWindowStyleMask,
};
use objc2_foundation::{NSDictionary, NSError, NSPoint, NSRect, NSSize};
use objc2_web_kit::WKWebView;
use tao::platform::macos::WindowExtMacOS;
use tao::window::Window;

/// Where the traffic lights' centre line sits below the window's top: level with the sidebar's first row
/// (the 48 pt band; `Metrics.lightsY` in the original app's Theme.swift).
pub const LIGHTS_CENTRE_Y: f64 = 25.0;
/// The close button's left edge.
pub const LIGHTS_X: f64 = 16.0;

fn ns_window(window: &Window) -> Option<&NSWindow> {
    let ptr = window.ns_window() as *const NSWindow;
    // SAFETY: tao hands out its live NSWindow; we only use it on the main thread while `window` lives.
    unsafe { ptr.as_ref() }
}

/// The window as glass: an `NSVisualEffectView` (sidebar material, behind-window blending, following the
/// window's active state and appearance) under the transparent shell webview. Reduce Transparency is
/// honoured by AppKit itself (the material turns opaque).
pub fn install_vibrancy(window: &Window) {
    let (Some(mtm), Some(win)) = (MainThreadMarker::new(), ns_window(window)) else { return };
    let Some(content) = win.contentView() else { return };
    let effect = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), content.bounds());
    effect.setMaterial(NSVisualEffectMaterial::Sidebar);
    effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    effect.setState(NSVisualEffectState::FollowsWindowActiveState);
    effect.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    // Below every other subview (the shell webview and the pages).
    content.addSubview_positioned_relativeTo(&effect, NSWindowOrderingMode::Below, None);
}

/// Put the traffic lights on the sidebar's first row: grow the title bar container to twice the centre
/// line and move the three buttons to it. AppKit resets them on some changes, so this runs again on every
/// resize. Skipped in full screen (the title bar lives in its own window there).
pub fn place_traffic_lights(window: &Window) {
    let Some(win) = ns_window(window) else { return };
    if win.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let (Some(close), Some(mini), Some(zoom)) =
        (win.standardWindowButton(NSWindowButton::CloseButton), win.standardWindowButton(NSWindowButton::MiniaturizeButton), win.standardWindowButton(NSWindowButton::ZoomButton))
    else {
        return;
    };
    // SAFETY: plain view-hierarchy getters on the main thread.
    let Some(titlebar) = (unsafe { close.superview() }) else { return };
    let Some(container) = (unsafe { titlebar.superview() }) else { return };
    let bh = close.frame().size.height;
    let spacing = {
        let d = mini.frame().origin.x - close.frame().origin.x;
        if d > 0.0 { d } else { 20.0 }
    };
    let height = (LIGHTS_CENTRE_Y * 2.0).max(container.frame().size.height);
    let win_h = win.frame().size.height;
    let mut cf = container.frame();
    cf.size.height = height;
    cf.origin.y = win_h - height;
    container.setFrame(cf);
    titlebar.setFrame(container.bounds());
    let origins = geometry::traffic_light_origins(height, bh, LIGHTS_CENTRE_Y, LIGHTS_X, spacing);
    for (button, (x, y)) in [close, mini, zoom].iter().zip(origins) {
        let y = if titlebar.isFlipped() { LIGHTS_CENTRE_Y - bh / 2.0 } else { y };
        button.setFrameOrigin(NSPoint::new(x, y));
    }
}

/// Follow the shell's theme: the window's appearance drives the glass and the traffic lights.
pub fn set_appearance(window: &Window, appearance: Appearance) {
    let Some(win) = ns_window(window) else { return };
    // SAFETY: AppKit's constant appearance names.
    let name = unsafe {
        match appearance {
            Appearance::Light => Some(NSAppearanceNameAqua),
            Appearance::Dark => Some(NSAppearanceNameDarkAqua),
            Appearance::System => None,
        }
    };
    let ap: Option<Retained<NSAppearance>> = name.and_then(NSAppearance::appearanceNamed);
    win.setAppearance(ap.as_deref());
}

/// WebKit adjusts a webview's content insets for a full-size content view title bar, which would put the
/// shell's CSS `y = 0` below the title bar while the pages are placed from the window's top. Switch it off
/// (the selectors are checked first; when they are missing the shell's viewport report corrects for it).
pub fn no_content_insets(wk: &WKWebView) {
    unsafe {
        if wk.respondsToSelector(sel!(_setAutomaticallyAdjustsContentInsets:)) {
            let _: () = msg_send![wk, _setAutomaticallyAdjustsContentInsets: false];
        }
        if wk.respondsToSelector(sel!(_setTopContentInset:)) {
            let _: () = msg_send![wk, _setTopContentInset: 0.0f64];
        }
    }
}

/// Place a page: `b` is a top-left rect in the content view's points (already snapped to device pixels).
pub fn set_frame(wk: &WKWebView, b: Bounds) {
    // SAFETY: view-hierarchy getter on the main thread.
    let Some(parent) = (unsafe { wk.superview() }) else { return };
    let (x, y, w, h) = appkit_frame(b, parent.bounds().size.height, parent.isFlipped());
    wk.setFrame(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)));
}

/// A page's frame back as a top-left rect, and whether it is shown.
pub fn frame_of(wk: &WKWebView) -> (Bounds, bool) {
    let f = wk.frame();
    let frame = (f.origin.x, f.origin.y, f.size.width, f.size.height);
    let parent: Option<Retained<NSView>> = unsafe { wk.superview() };
    let b = match parent {
        Some(p) => from_appkit_frame(frame, p.bounds().size.height, p.isFlipped()),
        None => Bounds { x: frame.0, y: frame.1, w: frame.2, h: frame.3 },
    };
    (b, !wk.isHidden())
}

/// `takeSnapshotWithConfiguration:completionHandler:` → PNG (via the bitmap representation) → base64.
pub fn snapshot(wk: &WKWebView, done: Box<dyn FnOnce(Result<String, String>) + 'static>) {
    use block2::RcBlock;
    let slot = std::cell::RefCell::new(Some(done));
    let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        let Some(done) = slot.borrow_mut().take() else { return };
        // SAFETY: WebKit passes either a live image or an error for the duration of the call.
        match unsafe { image.as_ref() } {
            Some(img) => done(png_base64(img)),
            None => {
                let msg = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_else(|| "no image".into());
                done(Err(msg))
            }
        }
    });
    unsafe { wk.takeSnapshotWithConfiguration_completionHandler(None, &handler) };
}

fn png_base64(image: &NSImage) -> Result<String, String> {
    use base64::Engine as _;
    let tiff = image.TIFFRepresentation().ok_or("the snapshot has no image data")?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("could not read the snapshot")?;
    let props = NSDictionary::new();
    // SAFETY: an empty property dictionary of the right key type.
    let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &props) }.ok_or("could not encode the snapshot")?;
    Ok(base64::engine::general_purpose::STANDARD.encode(png.to_vec()))
}
