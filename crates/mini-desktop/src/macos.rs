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
