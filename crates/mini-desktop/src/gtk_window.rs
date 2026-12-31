//! How Mini's windows look and measure on Linux: the ground GTK shows around the web view, the client-side title bar's
//! colours, the icon in every size, the size of the content, text size and spell checking.
//!
//! The desktop keeps its own title bar (`titlebar.rs`). Where the desktop draws it (KDE, X11 window managers) nothing
//! here reaches it. Where GTK draws it (GNOME on Wayland), the bar keeps its height, buttons and text, and only takes
//! Mini's ground, so the bar and the shell under it read as one surface. GTK is single-threaded: everything here runs
//! on the main thread.

use crate::window_state::Ground;
use gtk::glib;
use gtk::glib::translate::IntoGlib as _;
use gtk::prelude::*;
use std::cell::{Cell, RefCell};
use tao::platform::unix::WindowExtUnix as _;
use tao::window::Window;

/// The style class every window of Mini's own has; the stylesheet below touches nothing else.
const CLASS: &str = "mini-window";
/// The style class of the borderless floating panels (palette, tray popover).
const PANEL_CLASS: &str = "mini-panel";
/// Mini's grounds before a shell has ever said its own (a first start).
const LIGHT: Ground = Ground { rgb: [0xfa, 0xfa, 0xfb], dark: false, edge: Some([0xf2, 0xf2, 0xf3]) };
const DARK: Ground = Ground { rgb: [0x0c, 0x0c, 0x0e], dark: true, edge: Some([0x11, 0x11, 0x12]) };

thread_local! {
    static STYLE: RefCell<Option<gtk::CssProvider>> = const { RefCell::new(None) };
    static SHOWN: Cell<Option<Ground>> = const { Cell::new(None) };
}

/// Relative luminance (WCAG) of an sRGB colour, 0 to 1.
fn luminance(rgb: [u8; 3]) -> f64 {
    let lin = |c: u8| {
        let c = f64::from(c) / 255.0;
        if c <= 0.040_45 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    };
    0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
}

/// The text colour of the title bar on `ground`: whichever of Mini's two inks reads better there.
fn ink(ground: [u8; 3]) -> &'static str {
    // Black and white text have the same contrast at luminance 0.179.
    if luminance(ground) > 0.179 { "#1d1d1f" } else { "#f5f5f7" }
}

/// The stylesheet for `ground`. A server-side frame has no `headerbar`, so those rules never reach one.
fn stylesheet(ground: Ground) -> String {
    // The bar meets the shell's top edge, so it takes that colour; the ground is the stage's.
    let edge = ground.edge.unwrap_or(ground.rgb);
    let [r, g, b] = edge;
    let (bg, ink) = (format!("rgb({r},{g},{b})"), ink(edge));
    let bar = format!("window.{CLASS} headerbar.titlebar.default-decoration");
    format!(
        "window.{CLASS} {{ background-color: {bg}; }}\n\
         {bar}, {bar}:backdrop {{ background-color: {bg}; background-image: none; border-color: transparent; border-image: none; box-shadow: none; text-shadow: none; color: {ink}; }}\n\
         {bar} .title {{ color: {ink}; text-shadow: none; }}\n\
         {bar}:backdrop .title {{ color: alpha({ink}, 0.62); }}\n\
         {bar} button.titlebutton {{ color: {ink}; text-shadow: none; -gtk-icon-shadow: none; }}\n\
         {bar}:backdrop button.titlebutton {{ color: alpha({ink}, 0.62); }}\n\
         window.{PANEL_CLASS}, window.{PANEL_CLASS} > decoration, window.{PANEL_CLASS} > decoration:backdrop {{ background-color: transparent; background-image: none; box-shadow: none; border: none; margin: 0; padding: 0; }}\n"
    )
}

/// The shell painted `ground`: the area around the web view and a client-side title bar take it too.
pub fn set_ground(ground: Ground) {
    if SHOWN.with(|s| s.replace(Some(ground))) == Some(ground) {
        return;
    }
    let Some(screen) = gtk::gdk::Screen::default() else { return };
    let provider = STYLE.with(|s| {
        s.borrow_mut()
            .get_or_insert_with(|| {
                let provider = gtk::CssProvider::new();
                gtk::StyleContext::add_provider_for_screen(&screen, &provider, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
                provider
            })
            .clone()
    });
    if let Err(e) = provider.load_from_data(stylesheet(ground).as_bytes()) {
        tracing::debug!("the title bar kept the desktop's colours: {e}");
    }
}

/// The ground before any shell has painted: the one the last start saved, else Mini's own in the desktop's scheme.
pub fn first_ground(saved: Option<Ground>) -> Ground {
    saved.unwrap_or_else(|| {
        let dark = gtk::Settings::default().is_some_and(|s| s.is_gtk_application_prefer_dark_theme());
        if dark { DARK } else { LIGHT }
    })
}

/// Dress a window of Mini's own that was just built: its ground (never the GTK theme's grey) and full screen kept in step
/// with the window manager, which can enter and leave it by itself.
pub fn dress(window: &Window) {
    if SHOWN.with(Cell::get).is_none() {
        set_ground(first_ground(None));
    }
    window.gtk_window().style_context().add_class(CLASS);
}

/// Dress a borderless floating panel (built with `with_skip_taskbar`, so no taskbar or pager entry): a dialog to the window manager (centred, on top,
/// not tiled), and nothing drawn around the web view.
pub fn dress_panel(window: &Window) {
    let w = window.gtk_window();
    w.style_context().add_class(PANEL_CLASS);
    w.set_type_hint(gtk::gdk::WindowTypeHint::Dialog);
}

/// Whether a see-through window is drawn as one: without a compositor (a bare X11 window manager) it would be black.
pub fn see_through() -> bool {
    gtk::gdk::Screen::default().is_some_and(|s| s.is_composited() && s.rgba_visual().is_some())
}

/// The window a panel belongs to while it shows: the desktop puts a dialog over its parent, which is the only say an app
/// has in where a window goes on Wayland. `None` when Mini has no window on screen: then the desktop centres it.
pub fn set_panel_parent(window: &Window, parent: Option<&Window>) {
    window.gtk_window().set_transient_for(parent.map(|p| p.gtk_window()));
}

/// The area free of panels and docks on the monitor that holds `(x, y)` (logical pixels).
pub fn work_area_at(x: f64, y: f64) -> Option<crate::window_state::MonitorRect> {
    let monitor = gtk::gdk::Display::default()?.monitor_at_point(x.round() as i32, y.round() as i32)?;
    let r = monitor.workarea();
    (r.width() > 0 && r.height() > 0).then(|| (f64::from(r.x()), f64::from(r.y()), f64::from(r.width()), f64::from(r.height())))
}

/// Where the pointer is. A Wayland desktop says so only while it is over a Mini window.
pub fn pointer() -> Option<(f64, f64)> {
    let (_, x, y) = gtk::gdk::Display::default()?.default_seat()?.pointer()?.position();
    Some((f64::from(x), f64::from(y)))
}

/// The same for the monitor the pointer is on.
pub fn pointer_work_area() -> Option<crate::window_state::MonitorRect> {
    let (x, y) = pointer()?;
    work_area_at(x, y)
}

/// Where a click on the tray icon was. Some panels report no place for it (0, 0); the pointer is on the icon then.
pub fn tray_anchor(anchor: (f64, f64, f64, f64)) -> (f64, f64, f64, f64) {
    let (x, y, w, h) = anchor;
    if (x + w / 2.0).abs() > 0.5 || (y + h / 2.0).abs() > 0.5 {
        return anchor;
    }
    pointer().map_or(anchor, |(x, y)| (x, y, 0.0, 0.0))
}

/// Let the next `present` of `window` take the keyboard: `token` is what the desktop gave the launch that asked for it (an
/// XDG activation token on Wayland, a startup id on X11). A desktop that wants one otherwise only flashes the window.
pub fn activate_with(window: &Window, token: &str) {
    use gtk::glib::translate::ToGlibPtr as _;
    let w = window.gtk_window();
    let display = w.display();
    if display.backend().is_wayland() {
        // SAFETY: the display is a live GdkWaylandDisplay (checked), and GDK copies the text.
        unsafe {
            let display: *mut gtk::gdk::ffi::GdkDisplay = display.to_glib_none().0;
            gdk_wayland_sys::gdk_wayland_display_set_startup_notification_id(display.cast(), token.to_glib_none().0);
        }
    } else {
        w.set_startup_id(token);
    }
}

/// Give `window` the keyboard on X11 for something the person just did (a shortcut, a click on the tray icon, a launch).
/// tao presents it with no time, which window managers with focus protection (Metacity, KWin, Xfwm) take for a window that
/// opened by itself: it then shows behind, or without the keyboard. The server's own time says it is wanted now.
pub fn take_focus(window: &Window) {
    if gtk::gdk::Display::default().is_none_or(|d| !d.backend().is_x11()) {
        return;
    }
    let w = window.gtk_window().downgrade();
    // tao shows the window from its own queue: this comes right after.
    glib::idle_add_local_once(move || {
        use gtk::glib::translate::ToGlibPtr as _;
        let Some(w) = w.upgrade().filter(|w| w.is_visible()) else { return };
        let Some(gdk) = w.window() else { return };
        // SAFETY: `gdk` is a live GdkX11Window (the display is X11), as GDK's function needs.
        let now = unsafe {
            let gdk: *mut gtk::gdk::ffi::GdkWindow = gdk.to_glib_none().0;
            gdk_x11_sys::gdk_x11_get_server_time(gdk.cast())
        };
        w.present_with_time(now);
    });
}

/// The size of the window's content in logical pixels: what `with_inner_size` takes and what the shell fills. tao's own
/// `inner_size` counts a client-side title bar (and, when not maximized, its shadow) as content.
pub fn content_size(window: &Window) -> (f64, f64) {
    let (w, h) = window.gtk_window().size();
    (f64::from(w), f64::from(h))
}

/// Whether the window is in full screen as the window manager has it.
pub fn full_screen(window: &Window) -> bool {
    window.gtk_window().window().is_some_and(|w| w.state().contains(gtk::gdk::WindowState::FULLSCREEN))
}

/// Give every window (dialogs and choosers too) Mini's icon in the sizes panels and switchers draw, each scaled once from
/// the artwork. With only the 128 px one, title bars and taskbars shrink it by dropping pixels.
pub fn set_default_icons(rgba: &[u8], side: u32) {
    gtk::Window::set_default_icon_list(&icon_list(rgba, side));
}

/// The same for one window, whose own icon would otherwise win.
pub fn set_icons(window: &Window, rgba: &[u8], side: u32) {
    window.gtk_window().set_icon_list(&icon_list(rgba, side));
}

const ICON_SIDES: [i32; 7] = [16, 22, 24, 32, 48, 64, 128];

fn icon_list(rgba: &[u8], side: u32) -> Vec<gtk::gdk_pixbuf::Pixbuf> {
    use gtk::gdk_pixbuf::{Colorspace, InterpType, Pixbuf};
    let Ok(side) = i32::try_from(side) else { return Vec::new() };
    if side <= 0 || rgba.len() as i64 != i64::from(side) * i64::from(side) * 4 {
        return Vec::new();
    }
    let full = Pixbuf::from_bytes(&glib::Bytes::from(rgba), Colorspace::Rgb, true, 8, side, side, side * 4);
    ICON_SIDES
        .into_iter()
        .filter(|s| *s <= side)
        .filter_map(|s| {
            // Halving first keeps thin shapes: gdk-pixbuf's filters look at too few pixels for one large step.
            let mut at = full.clone();
            while at.width() / 2 >= s && at.width() > s {
                at = at.scale_simple(at.width() / 2, at.width() / 2, InterpType::Bilinear)?;
            }
            if at.width() == s { Some(at) } else { at.scale_simple(s, s, InterpType::Bilinear) }
        })
        .collect()
}

// ---------------------------------------------------------------- text size

/// How much larger the desktop asks for text than usual, from GTK's `gtk-xft-dpi` (1024ths of a dot per inch; 96 is
/// usual). GNOME's Large Text and text scaling factor and KDE's font DPI all arrive there, and WebKitGTK draws its pages
/// larger by it. Whole-pixel window scaling is not part of it: GTK applies that itself.
fn text_scale(xft_dpi: i32) -> f64 {
    if xft_dpi <= 0 { 1.0 } else { f64::from(xft_dpi) / 1024.0 / 96.0 }
}

/// The desktop's text scale now.
pub fn current_text_scale() -> f64 {
    gtk::Settings::default().map_or(1.0, |s| text_scale(s.gtk_xft_dpi()))
}

// ---------------------------------------------------------------- a page's own menu

/// What a page's right-click menu says for a stock item that would name a window: Mini opens those pages as tabs.
fn page_menu_label(action: webkit2gtk::ContextMenuAction) -> Option<&'static str> {
    use webkit2gtk::ContextMenuAction as A;
    match action {
        A::OpenLinkInNewWindow => Some("Open Link in New Tab"),
        A::OpenImageInNewWindow => Some("Open Image in New Tab"),
        A::OpenVideoInNewWindow => Some("Open Video in New Tab"),
        A::OpenAudioInNewWindow => Some("Open Audio in New Tab"),
        A::OpenFrameInNewWindow => Some("Open Frame in New Tab"),
        _ => None,
    }
}

/// What the app is told of a right-click in its page (CONTRACT § 3.1, `contextMenu`), for the app to draw the menu itself. `at`: where
/// the pointer was, in the page's CSS pixels; none when a key asked for the menu. `size`: the page's own width and height in the same.
fn page_menu_asked(at: Option<(f64, f64)>, size: (f64, f64), link: Option<String>, media: Option<(&str, String)>, selected: bool) -> serde_json::Value {
    let mut out = serde_json::json!({ "byKey": at.is_none(), "selected": selected, "vw": size.0.round(), "vh": size.1.round() });
    if let Some((x, y)) = at {
        out["x"] = x.max(0.0).round().into();
        out["y"] = y.max(0.0).round().into();
    }
    if let Some(link) = link {
        out["linkUrl"] = link.into();
    }
    if let Some((kind, src)) = media {
        out["mediaType"] = kind.into();
        out["srcUrl"] = src.into();
    }
    out
}

/// The right-click menu of a page. With `ask` the app draws its own (`create {pageMenu: true}`), except in a text field, whose menu
/// is the system's: it corrects spelling and pastes. Without, the system's menu says what Mini does with a page. WebKit asks only when
/// the page did not take the right-click for a menu of its own.
pub fn page_menu(view: &wry::WebView, ask: Option<Box<dyn Fn(serde_json::Value)>>) {
    use webkit2gtk::{ContextMenuExt as _, ContextMenuItem, ContextMenuItemExt as _, HitTestResultExt as _, WebViewExt as _};
    use wry::WebViewExtUnix as _;
    view.webview().connect_context_menu(move |page, menu, event, hit| {
        if let Some(ask) = ask.as_ref().filter(|_| !hit.context_is_editable()) {
            let pressed = matches!(event.event_type(), gtk::gdk::EventType::ButtonPress | gtk::gdk::EventType::ButtonRelease);
            let zoom = page.zoom_level().max(0.1);
            let at = event.coords().filter(|_| pressed).map(|(x, y)| (x / zoom, y / zoom));
            let media = if hit.context_is_image() { hit.image_uri().map(|u| ("image", u.to_string())) } else { None };
            let media = media.or_else(|| hit.context_is_media().then(|| hit.media_uri()).flatten().map(|u| ("video", u.to_string())));
            let size = (f64::from(page.allocated_width()) / zoom, f64::from(page.allocated_height()) / zoom);
            ask(page_menu_asked(at, size, hit.link_uri().map(|u| u.to_string()), media, hit.context_is_selection()));
            return true;
        }
        for (at, item) in menu.items().into_iter().enumerate() {
            let action = item.stock_action();
            if let (Some(label), Ok(at)) = (page_menu_label(action), i32::try_from(at)) {
                menu.remove(&item);
                menu.insert(&ContextMenuItem::from_stock_action_with_label(action, label), at);
            }
        }
        false
    });
}

/// F11 in a page the agent drives: such a page gets none of Mini's own key hooks, so without this full screen could not be
/// left with the page focused. Only a key the person pressed counts, never one the agent sent.
pub fn full_screen_key(view: &wry::WebView) {
    use wry::WebViewExtUnix as _;
    view.webview().connect_key_press_event(|page, event| {
        let mods = gtk::accelerator_get_default_mod_mask();
        let sent = event.as_ref().send_event != 0;
        if sent || event.keyval() != gtk::gdk::keys::constants::F11 || !(event.state() & mods).is_empty() {
            return glib::Propagation::Proceed;
        }
        let Some(window) = page.toplevel().and_then(|t| t.downcast::<gtk::Window>().ok()) else {
            return glib::Propagation::Proceed;
        };
        // The shell learns it from the resize that follows (`push_full_screen`), as for the window manager's own key.
        if window.window().is_some_and(|w| w.state().contains(gtk::gdk::WindowState::FULLSCREEN)) {
            window.unfullscreen();
        } else {
            window.fullscreen();
        }
        glib::Propagation::Stop
    });
}

/// How long after Ctrl+W a page may stop answering and still be closed by it. WebKit calls a page stuck three seconds after a key.
const STUCK_WITHIN: std::time::Duration = std::time::Duration::from_secs(5);

/// When Ctrl+W was pressed in a page that has not handed it on yet.
pub type WaitingKey = std::rc::Rc<std::cell::Cell<Option<std::time::Instant>>>;

/// Ctrl+W as pressed, on its own: no other modifier with it.
fn is_close_key(key: gtk::gdk::keys::Key, state: gtk::gdk::ModifierType) -> bool {
    use gtk::gdk::keys::constants as keys;
    let mods = gtk::gdk::ModifierType::CONTROL_MASK | gtk::gdk::ModifierType::SHIFT_MASK | gtk::gdk::ModifierType::MOD1_MASK | gtk::gdk::ModifierType::SUPER_MASK;
    (key == keys::w || key == keys::W) && state & mods == gtk::gdk::ModifierType::CONTROL_MASK
}

/// Ctrl+W in a page that has stopped answering. A page's own script hands the key on (`page-peek.js`), which a stuck page never
/// does. WebKit knows when a page is stuck: at once if it was before the key, otherwise three seconds after it. `close` runs then.
/// `waiting` holds a key still waiting for that; whoever hears the key from the page itself empties it.
pub fn stuck_close_key(view: &wry::WebView, waiting: WaitingKey, close: impl Fn() + 'static) {
    use webkit2gtk::WebViewExt as _;
    use wry::WebViewExtUnix as _;
    let close = std::rc::Rc::new(close);
    let page = view.webview();
    let (at, now_close) = (waiting.clone(), close.clone());
    page.connect_key_press_event(move |page, event| {
        // Only a key the person pressed counts, never one the agent sent.
        if event.as_ref().send_event != 0 || !is_close_key(event.keyval(), event.state()) {
            return glib::Propagation::Proceed;
        }
        if page.is_web_process_responsive() {
            at.set(Some(std::time::Instant::now()));
            return glib::Propagation::Proceed;
        }
        at.set(None);
        now_close();
        glib::Propagation::Stop
    });
    let at = waiting;
    page.connect_is_web_process_responsive_notify(move |page| {
        if !page.is_web_process_responsive() && at.take().is_some_and(|t| t.elapsed() < STUCK_WITHIN) {
            close();
        }
    });
}

// ---------------------------------------------------------------- spell checking

/// The dictionaries to try for the person's languages (`glib::language_names`: `en_IN.UTF-8`, `en_IN`, `en`, `C`), then
/// the common spellings of the first language, whose own variant often has no dictionary installed.
fn spelling_candidates(languages: &[String]) -> (Vec<String>, Vec<String>) {
    let mut own: Vec<String> = Vec::new();
    for l in languages {
        let l = l.split(['.', '@']).next().unwrap_or("");
        if !l.is_empty() && l != "C" && l != "POSIX" && !own.iter().any(|o| o == l) {
            own.push(l.to_string());
        }
    }
    let first = own.first().map(|l| l.split('_').next().unwrap_or("").to_string());
    let fallback = match first.as_deref() {
        None | Some("en") => vec!["en_US".to_string(), "en_GB".to_string()],
        Some(l) => vec![format!("{l}_{}", l.to_ascii_uppercase())],
    };
    (own, fallback)
}

/// What Mini's own pages may ask the engine for on this computer: the microphone, as on a Mac, and nothing else. Which app may
/// listen is decided before that: the shell gives only first-party frames `allow="microphone"`, and asks the person for the app.
pub fn shell_may(kind: wry::PermissionKind) -> wry::PermissionResponse {
    match kind {
        wry::PermissionKind::Microphone => wry::PermissionResponse::Allow,
        _ => wry::PermissionResponse::Default,
    }
}

/// Turn on spell checking in fields that allow it, for `view`'s web context (every view of a context shares it). Without a
/// dictionary for the person's language nothing is underlined and nothing else changes.
pub fn enable_spell_checking(view: &wry::WebView) {
    use webkit2gtk::{WebContextExt as _, WebViewExt as _};
    use wry::WebViewExtUnix as _;
    let Some(context) = view.webview().context() else { return };
    if context.is_spell_checking_enabled() {
        return;
    }
    let names: Vec<String> = glib::language_names().iter().map(ToString::to_string).collect();
    let (own, fallback) = spelling_candidates(&names);
    // WebKit keeps only the languages that have a dictionary.
    let found = [own, fallback].iter().any(|list| {
        let list: Vec<&str> = list.iter().map(String::as_str).collect();
        context.set_spell_checking_languages(&list);
        !context.spell_checking_languages().is_empty()
    });
    if found {
        context.set_spell_checking_enabled(true);
    } else {
        tracing::debug!("no spelling dictionary for the desktop's language");
    }
}

/// Let the engine free `view` once it is closed. wry's message handler sits on the view's content manager and holds the view, which
/// holds the manager, so without this a closed page stayed in memory for as long as Mini ran, and a private one with a thread and
/// a whole session of its own. Call it on every new web view that has an IPC handler.
pub fn free_when_closed(view: &wry::WebView) {
    use webkit2gtk::{UserContentManagerExt as _, WebViewExt as _};
    use wry::WebViewExtUnix as _;
    // wry destroys the widget when the view is dropped.
    view.webview().connect_destroy(|view| {
        let Some(manager) = view.user_content_manager() else { return };
        manager.unregister_script_message_handler("ipc");
        let object: *mut glib::gobject_ffi::GObject = manager.upcast_ref::<glib::Object>().as_ptr();
        // SAFETY: `object` is alive for the whole block (`manager` holds it), its class knows the signal, and this runs on the GTK main
        // thread, as every use of a web view does. The view is going away, so no message is left to be heard.
        unsafe {
            let signal = glib::gobject_ffi::g_signal_lookup(c"script-message-received".as_ptr(), manager.type_().into_glib());
            glib::gobject_ffi::g_signal_handlers_disconnect_matched(object, glib::gobject_ffi::G_SIGNAL_MATCH_ID, signal, 0, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_ctrl_w_on_its_own_closes_a_stuck_page() {
        use gtk::gdk::{keys::constants as keys, ModifierType as M};
        assert!(is_close_key(keys::w, M::CONTROL_MASK));
        assert!(is_close_key(keys::W, M::CONTROL_MASK | M::LOCK_MASK), "with Caps Lock on");
        assert!(is_close_key(keys::w, M::CONTROL_MASK | M::MOD2_MASK), "with Num Lock on");
        assert!(!is_close_key(keys::w, M::empty()), "a letter typed in the page");
        assert!(!is_close_key(keys::W, M::CONTROL_MASK | M::SHIFT_MASK));
        assert!(!is_close_key(keys::w, M::CONTROL_MASK | M::MOD1_MASK));
        assert!(!is_close_key(keys::e, M::CONTROL_MASK));
    }

    #[test]
    fn minis_own_pages_may_use_the_microphone_and_nothing_else() {
        use wry::{PermissionKind, PermissionResponse};
        assert!(matches!(shell_may(PermissionKind::Microphone), PermissionResponse::Allow));
        for kind in [PermissionKind::Camera, PermissionKind::DisplayCapture, PermissionKind::Geolocation, PermissionKind::Notifications] {
            assert!(matches!(shell_may(kind), PermissionResponse::Default));
        }
    }

    #[test]
    fn the_title_bars_ink_reads_on_its_ground() {
        assert_eq!(ink(LIGHT.rgb), "#1d1d1f");
        assert_eq!(ink(DARK.rgb), "#f5f5f7");
        assert_eq!(ink([255, 214, 10]), "#1d1d1f", "a bright pack colour takes dark text");
        assert_eq!(ink([0, 60, 160]), "#f5f5f7");
    }

    #[test]
    fn the_stylesheet_names_only_minis_windows() {
        let css = stylesheet(Ground { rgb: [1, 2, 3], dark: true, edge: None });
        assert!(css.contains("rgb(1,2,3)"));
        assert!(stylesheet(Ground { rgb: [1, 2, 3], dark: true, edge: Some([4, 5, 6]) }).contains("rgb(4,5,6)"));
        for rule in css.lines().filter(|l| l.contains('{')) {
            for selector in rule.split('{').next().unwrap_or("").split(',') {
                assert!(selector.trim().starts_with("window.mini-"), "{selector}");
            }
        }
    }

    #[test]
    fn text_scale_follows_the_desktops_font_dpi() {
        assert_eq!(text_scale(96 * 1024), 1.0);
        assert_eq!(text_scale(120 * 1024), 1.25);
        assert_eq!(text_scale(144 * 1024), 1.5);
        assert_eq!(text_scale(-1), 1.0, "unset");
    }

    #[test]
    fn a_pages_menu_names_tabs_not_windows() {
        use webkit2gtk::ContextMenuAction as A;
        assert_eq!(page_menu_label(A::OpenLinkInNewWindow), Some("Open Link in New Tab"));
        assert_eq!(page_menu_label(A::Reload), None);
        assert_eq!(page_menu_label(A::CopyLinkToClipboard), None);
    }

    #[test]
    fn the_app_hears_what_is_under_a_right_click() {
        let link = Some("https://harbour.example/tides".to_string());
        let asked = page_menu_asked(Some((10.4, -0.2)), (800.0, 600.4), link, Some(("image", "https://harbour.example/map.png".into())), false);
        let want = serde_json::json!({ "byKey": false, "selected": false, "vw": 800.0, "vh": 600.0, "x": 10.0, "y": 0.0,
            "linkUrl": "https://harbour.example/tides", "mediaType": "image", "srcUrl": "https://harbour.example/map.png" });
        assert_eq!(asked, want);
        assert_eq!(page_menu_asked(None, (800.0, 600.0), None, None, true), serde_json::json!({ "byKey": true, "selected": true, "vw": 800.0, "vh": 600.0 }));
    }

    #[test]
    fn the_icon_comes_in_every_size_that_is_drawn() {
        let red: Vec<u8> = [200, 10, 10, 255].repeat(128 * 128);
        let list = icon_list(&red, 128);
        assert_eq!(list.iter().map(|p| p.width()).collect::<Vec<_>>(), ICON_SIDES);
        for p in &list {
            assert!(p.has_alpha() && p.height() == p.width());
            assert_eq!(p.read_pixel_bytes()[..4], [200, 10, 10, 255], "{}", p.width());
        }
        assert!(icon_list(&red[4..], 128).is_empty(), "a picture of another size");
    }

    #[test]
    fn spelling_uses_the_persons_languages_then_a_common_variant() {
        let names = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let (own, fallback) = spelling_candidates(&names(&["en_IN.UTF-8", "en_IN", "en.UTF-8", "en", "C"]));
        assert_eq!(own, ["en_IN", "en"]);
        assert_eq!(fallback, ["en_US", "en_GB"]);
        let (own, fallback) = spelling_candidates(&names(&["de_AT", "de", "C"]));
        assert_eq!(own, ["de_AT", "de"]);
        assert_eq!(fallback, ["de_DE"]);
        let (own, fallback) = spelling_candidates(&names(&["C"]));
        assert!(own.is_empty());
        assert_eq!(fallback, ["en_US", "en_GB"]);
    }
}
