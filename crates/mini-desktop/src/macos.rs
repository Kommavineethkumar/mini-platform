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

        #[unsafe(method(miniAllApps:))]
        fn all_apps(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::AllApps));
        }

        #[unsafe(method(miniReload:))]
        fn reload(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Reload));
        }

        #[unsafe(method(miniInspect:))]
        fn inspect(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Inspect));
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
    view_items.push(item(mtm, "Developer Tools", Some(sel!(miniInspect:)), "i", cmd | NSEventModifierFlags::Option, Some(t)));
    view_items.push(item(mtm, "Toggle Sidebar", Some(sel!(miniToggleSidebar:)), "\\", cmd, Some(t)));
    view_items.push(item(mtm, "All Apps…", Some(sel!(miniAllApps:)), "a", cmd | NSEventModifierFlags::Shift, Some(t)));
    view_items.push(item(mtm, "Enter Full Screen", Some(sel!(toggleFullScreen:)), "f", cmd | NSEventModifierFlags::Control, None));
    let (view_top, _view_menu) = submenu(mtm, "View", &view_items);

    // Window: `setWindowsMenu` below registers every titled window with AppKit; ⌘` and ⌘~ stay untouched so macOS's
    // native `_cycleWindows:` handles them once per press without racing a menu key equivalent.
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
use objc2_web_kit::{WKContentMode, WKWebView};
use tao::platform::macos::WindowExtMacOS;
use tao::window::Window;

/// Where the traffic lights' centre line sits below the window's top: level with the sidebar's first row
/// (the 48 pt band; `Metrics.lightsY` in the original app's Theme.swift).
pub const LIGHTS_CENTRE_Y: f64 = 25.0;
/// The close button's left edge.
pub const LIGHTS_X: f64 = 16.0;
/// A pop-out window's slim title bar is 38 pt tall (`.pop-bar` in the shell): the lights are centred in it.
pub const POP_LIGHTS_CENTRE_Y: f64 = 19.0;
pub const POP_LIGHTS_X: f64 = 14.0;

fn ns_window(window: &Window) -> Option<&NSWindow> {
    let ptr = window.ns_window() as *const NSWindow;
    // SAFETY: tao hands out its live NSWindow; we only use it on the main thread while `window` lives.
    unsafe { ptr.as_ref() }
}

/// Bring `window` forward as key without queuing tao's async `activateIgnoringOtherApps(true)` when Mini is already
/// the active application (re-activating `NSApp` mid-Space-transition snaps macOS Full Screen Spaces back and forth).
pub fn focus_window(window: &Window) {
    let (Some(mtm), Some(win)) = (MainThreadMarker::new(), ns_window(window)) else { return };
    let app = NSApplication::sharedApplication(mtm);
    if !app.isActive() {
        #[allow(deprecated)]
        app.activateIgnoringOtherApps(true);
    }
    if !win.isKeyWindow() || !win.isVisible() {
        win.makeKeyAndOrderFront(None);
    }
}

/// The window as glass: an `NSVisualEffectView` (`UnderWindowBackground` material, behind-window blending, active
/// state following the window's appearance) under the transparent shell webview. `UnderWindowBackground` lets genuine
/// behind-window colour diffuse through in both light and dark modes (unlike `Sidebar`'s heavy charcoal fill), and
/// `Active` keeps the glass live when another window has focus; System Reduce Transparency is still honoured by AppKit.
pub fn install_vibrancy(window: &Window) {
    let (Some(mtm), Some(win)) = (MainThreadMarker::new(), ns_window(window)) else { return };
    let Some(content) = win.contentView() else { return };
    let effect = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), content.bounds());
    effect.setMaterial(NSVisualEffectMaterial::UnderWindowBackground);
    effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    effect.setState(NSVisualEffectState::Active);
    effect.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    // Below every other subview (the shell webview and the pages).
    content.addSubview_positioned_relativeTo(&effect, NSWindowOrderingMode::Below, None);
}

/// Put the traffic lights on the sidebar's first row (`pop`: on a pop-out's slim title bar): grow the title bar
/// container to twice the centre line and move the three buttons to it. AppKit resets them on some changes, so
/// this runs again on every resize. Skipped in full screen (the title bar lives in its own window there).
pub fn place_traffic_lights(window: &Window, pop: bool) {
    let (centre, x0) = if pop { (POP_LIGHTS_CENTRE_Y, POP_LIGHTS_X) } else { (LIGHTS_CENTRE_Y, LIGHTS_X) };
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
    let height = (centre * 2.0).max(container.frame().size.height);
    let win_h = win.frame().size.height;
    let mut cf = container.frame();
    cf.size.height = height;
    cf.origin.y = win_h - height;
    container.setFrame(cf);
    titlebar.setFrame(container.bounds());
    let origins = geometry::traffic_light_origins(height, bh, centre, x0, spacing);
    for (button, (x, y)) in [close, mini, zoom].iter().zip(origins) {
        let y = if titlebar.isFlipped() { centre - bh / 2.0 } else { y };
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

/// Apply Safari's desktop identity only to Browser page views.
pub fn configure_browser_page(wk: &WKWebView, user_agent: &str) {
    unsafe {
        wk.setCustomUserAgent(Some(&NSString::from_str(user_agent)));
        wk.configuration().defaultWebpagePreferences().setPreferredContentMode(WKContentMode::Desktop);
    }
}

/// Each page owns a clipped sibling space for WebKit's docked inspector.
pub struct ChildContainer(Retained<NSView>);

impl ChildContainer {
    pub fn attach(wk: &WKWebView, shown: bool) -> Self {
        let mtm = MainThreadMarker::from(wk);
        let container = NSView::initWithFrame(NSView::alloc(mtm), wk.frame());
        // `setClipsToBounds:` is available on newer AppKit; layer masking covers older systems.
        unsafe {
            if container.respondsToSelector(sel!(setClipsToBounds:)) {
                let _: () = msg_send![&*container, setClipsToBounds: true];
            }
            container.setWantsLayer(true);
            let layer: Option<Retained<AnyObject>> = msg_send![&*container, layer];
            if let Some(layer) = layer {
                let _: () = msg_send![&*layer, setMasksToBounds: true];
            }
            if let Some(parent) = wk.superview() {
                parent.addSubview(&container);
            }
            wk.removeFromSuperview();
            container.addSubview(wk);
        }
        wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
        container.setHidden(!shown);
        Self(container)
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

impl Drop for ChildContainer {
    fn drop(&mut self) {
        self.0.removeFromSuperview();
    }
}

/// Is the keyboard responder inside this page (including its internal content view)?
pub fn has_keyboard_focus(wk: &WKWebView) -> bool {
    let Some(window) = wk.window() else { return false };
    let Some(responder) = window.firstResponder() else { return false };
    responder.downcast_ref::<NSView>().is_some_and(|view| view.isDescendantOf(wk))
}

/// A page's frame back in the window content view, including its container's offset.
pub fn frame_of(wk: &WKWebView) -> (Bounds, bool) {
    let root = wk.window().and_then(|w| w.contentView());
    let f = wk.convertRect_toView(wk.bounds(), root.as_deref());
    let frame = (f.origin.x, f.origin.y, f.size.width, f.size.height);
    let b = match root {
        Some(p) => from_appkit_frame(frame, p.bounds().size.height, p.isFlipped()),
        None => Bounds { x: frame.0, y: frame.1, w: frame.2, h: frame.3 },
    };
    (b, !wk.isHiddenOrHasHiddenAncestor())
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


// ---------------------------------------------------------------------------------------------- cookies

use crate::cookies::{self, Cookie, NsKey, NsValue, Report};
use objc2::rc::Retained as Rc_;
use objc2::ClassType;
use objc2::runtime::AnyObject as Obj;
use objc2_foundation::{
    ns_string, NSArray, NSDate, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieExpires, NSHTTPCookieName, NSHTTPCookiePath, NSHTTPCookiePropertyKey, NSHTTPCookieSecure,
    NSHTTPCookieValue, NSHTTPCookieVersion, NSMutableDictionary, NSUUID,
};
use objc2_web_kit::{WKHTTPCookieStore, WKWebsiteDataStore};
use std::ptr::NonNull;

type ExportDone = Box<dyn FnOnce(Result<Vec<Cookie>, String>) + 'static>;
type ImportDone = Box<dyn FnOnce(Result<Report, String>) + 'static>;

/// The cookie store of a Mini store. Personal and agent pages use `WKWebsiteDataStore`s made from fixed
/// identifiers (macOS 14+, the same ones `native.rs` gives wry); on older systems they all use the default store.
fn cookie_store(identifier: Option<[u8; 16]>, mtm: MainThreadMarker) -> Rc_<WKHTTPCookieStore> {
    let custom = WKWebsiteDataStore::class().class_method(sel!(dataStoreForIdentifier:)).is_some();
    // SAFETY: plain class-method calls on the main thread.
    let data_store = match (custom, identifier) {
        (true, Some(bytes)) => unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(bytes), mtm) },
        _ => unsafe { WKWebsiteDataStore::defaultDataStore(mtm) },
    };
    unsafe { data_store.httpCookieStore() }
}

/// `-[WKHTTPCookieStore getAllCookies:]` → Mini cookies. SameSite, HttpOnly, Secure and the expiry date are
/// read from the `NSHTTPCookie`; macOS reports "no SameSite policy" as `null`.
pub fn export_cookies(identifier: Option<[u8; 16]>, done: ExportDone) {
    let Some(mtm) = MainThreadMarker::new() else { return done(Err("The cookie store can only be read on the main thread.".into())) };
    let store = cookie_store(identifier, mtm);
    let slot = std::cell::RefCell::new(Some(done));
    let handler = block2::RcBlock::new(move |list: NonNull<NSArray<NSHTTPCookie>>| {
        let Some(done) = slot.borrow_mut().take() else { return };
        // SAFETY: WebKit hands over a live array for the duration of the call.
        let list = unsafe { list.as_ref() };
        done(Ok(list.to_vec().iter().map(|c| from_ns_cookie(c)).collect()));
    });
    // SAFETY: the block is copied by WebKit and called once on the main thread.
    unsafe { store.getAllCookies(&handler) };
}

fn from_ns_cookie(c: &NSHTTPCookie) -> Cookie {
    let expires = c.expiresDate().map(|d| d.timeIntervalSince1970());
    // Compared as text: the constants' type differs between SDKs (wry issue 1616).
    let policy = c.sameSitePolicy().map(|p| p.to_string());
    cookies::from_ns(&c.name().to_string(), &c.value().to_string(), &c.domain().to_string(), &c.path().to_string(), expires, c.isSecure(), c.isHTTPOnly(), policy.as_deref())
}

/// Mini cookie → `NSHTTPCookie` (all attributes, including SameSite).
fn to_ns_cookie(c: &Cookie) -> Option<Rc_<NSHTTPCookie>> {
    let props: Rc_<NSMutableDictionary<NSHTTPCookiePropertyKey, Obj>> = NSMutableDictionary::new();
    for (key, value) in cookies::ns_properties(c) {
        // SAFETY: the NSHTTPCookie… constants are immutable global strings.
        let key: &NSString = unsafe {
            match key {
                NsKey::Name => NSHTTPCookieName,
                NsKey::Value => NSHTTPCookieValue,
                NsKey::Domain => NSHTTPCookieDomain,
                NsKey::Path => NSHTTPCookiePath,
                NsKey::Expires => NSHTTPCookieExpires,
                NsKey::Secure => NSHTTPCookieSecure,
                NsKey::Version => NSHTTPCookieVersion,
                // The documented literal keys (see wry issue 1616 for why not the constants).
                NsKey::HttpOnly => ns_string!("HttpOnly"),
                NsKey::SameSite => ns_string!("SameSite"),
            }
        };
        match value {
            NsValue::Text(t) => props.insert(key, &*NSString::from_str(&t)),
            NsValue::Date(secs) => props.insert(key, &*NSDate::dateWithTimeIntervalSince1970(secs)),
        };
    }
    // SAFETY: a plain factory call; it returns nil for a dictionary it cannot use.
    unsafe { NSHTTPCookie::cookieWithProperties(&props) }
}

/// `-[WKHTTPCookieStore setCookie:completionHandler:]` for each cookie. Cookies WebKit cannot build are skipped.
pub fn import_cookies(identifier: Option<[u8; 16]>, list: Vec<Cookie>, done: ImportDone) {
    let Some(mtm) = MainThreadMarker::new() else { return done(Err("The cookie store can only be changed on the main thread.".into())) };
    let store = cookie_store(identifier, mtm);
    let cookies: Vec<Rc_<NSHTTPCookie>> = list.iter().filter_map(to_ns_cookie).collect();
    let mut report = Report { imported: 0, skipped: list.len() - cookies.len() };
    if cookies.is_empty() {
        return done(Ok(report));
    }
    report.imported = cookies.len();
    let left = std::rc::Rc::new(std::cell::Cell::new(cookies.len()));
    let slot = std::rc::Rc::new(std::cell::RefCell::new(Some(done)));
    for cookie in &cookies {
        let (left, slot) = (left.clone(), slot.clone());
        let handler = block2::RcBlock::new(move || {
            left.set(left.get() - 1);
            if left.get() == 0 {
                if let Some(done) = slot.borrow_mut().take() {
                    done(Ok(report));
                }
            }
        });
        // SAFETY: the block is copied by WebKit and called once on the main thread.
        unsafe { store.setCookie_completionHandler(cookie, Some(&handler)) };
    }
}
