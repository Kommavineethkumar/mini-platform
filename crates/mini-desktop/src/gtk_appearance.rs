//! Light and dark on Linux: the GTK title bar, menus and WebKitGTK's `prefers-color-scheme` all follow the
//! `gtk-application-prefer-dark-theme` setting, so that one setting is what Mini writes.
//!
//! An explicit Light or Dark sets it. System follows the desktop's own choice, read from the XDG settings portal
//! (`org.freedesktop.appearance` `color-scheme`: 0 no preference, 1 dark, 2 light) and followed live through its
//! `SettingChanged` signal while System is chosen. With no preference, or no portal (older desktops, no D-Bus), the
//! setting goes back to what the GTK theme and `settings.ini` say. GTK is single-threaded: everything here runs on the
//! main thread, where `Native` runs and where the portal's signal is delivered.
//!
//! Many GTK themes come in one brightness only, and the lists WebKitGTK opens for a page's own menus and suggestions are
//! drawn with the theme: white lists on a dark page. Where the theme cannot follow, Mini takes GTK's own (`stand_in`).
//!
//! The desktop's accent colour comes from the same places; the shell shows it as its System accent.

use crate::ipc::Appearance;
use gtk::gio::{self, prelude::*};
use gtk::glib;
use gtk::prelude::{GtkSettingsExt, StyleContextExt};
use std::cell::{Cell, RefCell};

const PORTAL_NAME: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const PORTAL_SETTINGS: &str = "org.freedesktop.portal.Settings";
const NAMESPACE: &str = "org.freedesktop.appearance";
const KEY: &str = "color-scheme";
const ACCENT: &str = "accent-color";
/// GNOME's own settings, read where no settings portal answers.
const GNOME_INTERFACE: &str = "org.gnome.desktop.interface";
const PREFER_DARK: &str = "gtk-application-prefer-dark-theme";
const THEME: &str = "gtk-theme-name";
/// A portal that does not answer within this long is treated as absent: the call blocks the main thread.
const READ_TIMEOUT_MS: i32 = 500;

thread_local! {
    /// What Mini last asked for: `Some(dark)`, or `None` for the desktop's own default. Unset until the shell has said.
    static WANT: Cell<Option<Option<bool>>> = const { Cell::new(None) };
    /// Set while Mini itself writes the setting.
    static WRITING: Cell<bool> = const { Cell::new(false) };
    /// What the setting read after Mini's last write.
    static WROTE: Cell<Option<bool>> = const { Cell::new(None) };
    /// Set while GTK's own theme stands in for the desktop's.
    static STOOD_IN: Cell<bool> = const { Cell::new(false) };
    /// Whether the window follows the desktop (System); the portal's signal is ignored otherwise.
    static FOLLOW: Cell<bool> = const { Cell::new(false) };
    /// The portal proxy, once made: kept so its `SettingChanged` subscription lives as long as the app.
    static PORTAL: RefCell<Option<gio::DBusProxy>> = const { RefCell::new(None) };
    /// GNOME's interface settings, once made and subscribed to.
    static GNOME: RefCell<Option<gio::Settings>> = const { RefCell::new(None) };
    /// Told when the desktop's accent colour changes.
    static ACCENT_CHANGED: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
    /// Whether the portal was tried already (it is not retried when absent).
    static TRIED: Cell<bool> = const { Cell::new(false) };
}

/// What a portal `color-scheme` value asks for: `Some(dark)`, or `None` for no preference (and unknown values).
pub(crate) fn prefers_dark(scheme: u32) -> Option<bool> {
    match scheme {
        1 => Some(true),
        2 => Some(false),
        _ => None,
    }
}

/// The `u32` inside a portal reply, however many `v` boxes wrap it (the old `Read` adds one more than `ReadOne`).
fn scheme_in(v: &glib::Variant) -> Option<u32> {
    let mut v = v.clone();
    for _ in 0..4 {
        if let Some(n) = v.get::<u32>() {
            return Some(n);
        }
        if !v.is_container() || v.n_children() != 1 {
            return None;
        }
        v = v.child_value(0);
    }
    // Four wrappers are allowed. Read the value exposed by the last unwrap.
    v.get::<u32>()
}

/// Follow the shell's theme (Settings › Appearance › Theme).
pub fn set_appearance(appearance: Appearance) {
    let Some(settings) = gtk::Settings::default() else { return };
    match appearance {
        Appearance::Light | Appearance::Dark => {
            FOLLOW.with(|f| f.set(false));
            want(&settings, Some(appearance == Appearance::Dark));
        }
        Appearance::System => {
            FOLLOW.with(|f| f.set(true));
            want(&settings, desktop_dark());
        }
    }
}

/// Keep `dark` in force. tao writes the same setting on its own, from the desktop's preference, whenever that changes and
/// whenever a window is built: a person who chose Light would get a dark title bar, dark menus and dark pages around a
/// light Mini. Anything but Mini's own write is therefore answered with Mini's choice.
fn want(settings: &gtk::Settings, dark: Option<bool>) {
    if WANT.with(|w| w.replace(Some(dark))).is_none() {
        settings.connect_gtk_application_prefer_dark_theme_notify(|settings| {
            // GTK can tell of a write late, and of one that changed nothing: only another value is somebody else's. Writing
            // for anything less would be told again, without end.
            if !someone_elses(WRITING.with(Cell::get), WROTE.with(Cell::get), settings.is_gtk_application_prefer_dark_theme()) {
                return;
            }
            if let Some(dark) = WANT.with(Cell::get) {
                write(settings, dark);
            }
        });
    }
    write(settings, dark);
}

/// What the desktop prefers now: the portal's word, else GNOME's own setting (a session with no portal running).
fn desktop_dark() -> Option<bool> {
    match portal().and_then(|p| read(&p, KEY)).and_then(|v| scheme_in(&v)) {
        Some(scheme) => prefers_dark(scheme),
        None => gnome().and_then(|s| gnome_dark(&s.string(KEY))),
    }
}

/// GNOME's `color-scheme` names.
fn gnome_dark(scheme: &str) -> Option<bool> {
    match scheme {
        "prefer-dark" => Some(true),
        "prefer-light" => Some(false),
        _ => None,
    }
}

/// GNOME's interface settings, where they are installed (asking for a schema that is not there ends the process).
fn gnome() -> Option<gio::Settings> {
    if let Some(s) = GNOME.with(|g| g.borrow().clone()) {
        return Some(s);
    }
    let schema = gio::SettingsSchemaSource::default()?.lookup(GNOME_INTERFACE, true)?;
    if !schema.has_key(KEY) {
        return None;
    }
    let settings = gio::Settings::new(GNOME_INTERFACE);
    settings.connect_changed(None, |settings, key| {
        if key == KEY && FOLLOW.with(Cell::get) {
            if let Some(gtk) = gtk::Settings::default() {
                // The portal, when there is one, tells the same change through its own signal.
                if portal().and_then(|p| read(&p, KEY)).is_none() {
                    want(&gtk, gnome_dark(&settings.string(KEY)));
                }
            }
        } else if key == ACCENT {
            accent_changed();
        }
    });
    GNOME.with(|g| *g.borrow_mut() = Some(settings.clone()));
    Some(settings)
}

fn accent_changed() {
    ACCENT_CHANGED.with(|c| {
        if let Some(changed) = &*c.borrow() {
            changed();
        }
    });
}

/// The desktop's accent colour (`#rrggbb`): the portal's (GNOME 47, KDE Plasma), else GNOME's own setting. `None` where the
/// desktop has none or says it has no preference.
pub fn accent() -> Option<String> {
    let hex = |c: [u8; 3]| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]);
    if let Some(v) = portal().and_then(|p| read(&p, ACCENT)) {
        return accent_in(&v).map(hex);
    }
    let settings = gnome()?;
    let has = settings.settings_schema().is_some_and(|s| s.has_key(ACCENT));
    has.then(|| gnome_accent(&settings.string(ACCENT)).map(hex)).flatten()
}

/// Run `changed` whenever the desktop's accent colour changes.
pub fn on_accent_change(changed: impl Fn() + 'static) {
    ACCENT_CHANGED.with(|c| *c.borrow_mut() = Some(Box::new(changed)));
    // Whichever of the two answers is subscribed to from here on.
    let _ = accent();
}

/// The portal's `(ddd)`, red, green and blue from 0 to 1. A value outside that range means no accent.
fn accent_in(v: &glib::Variant) -> Option<[u8; 3]> {
    let mut v = v.clone();
    for _ in 0..4 {
        if let Some((r, g, b)) = v.get::<(f64, f64, f64)>() {
            let byte = |c: f64| (0.0..=1.0).contains(&c).then(|| (c * 255.0).round() as u8);
            return Some([byte(r)?, byte(g)?, byte(b)?]);
        }
        if !v.is_container() || v.n_children() != 1 {
            return None;
        }
        v = v.child_value(0);
    }
    None
}

/// GNOME 47's accent names, in the colours libadwaita draws them.
fn gnome_accent(name: &str) -> Option<[u8; 3]> {
    Some(match name {
        "blue" => [0x35, 0x84, 0xe4],
        "teal" => [0x21, 0x90, 0xa4],
        "green" => [0x3a, 0x94, 0x4a],
        "yellow" => [0xc8, 0x88, 0x00],
        "orange" => [0xed, 0x5b, 0x00],
        "red" => [0xe6, 0x2d, 0x42],
        "pink" => [0xd5, 0x61, 0x99],
        "purple" => [0x91, 0x41, 0xac],
        "slate" => [0x6f, 0x83, 0x96],
        _ => return None,
    })
}

/// Whether a change of the setting to `now` came from outside: not while Mini writes, and not Mini's own value told again.
fn someone_elses(writing: bool, wrote: Option<bool>, now: bool) -> bool {
    !writing && wrote != Some(now)
}

fn write(settings: &gtk::Settings, dark: Option<bool>) {
    WRITING.with(|w| w.set(true));
    match dark {
        // Every write makes GTK read its theme again, so an unchanged one is left out.
        Some(dark) if settings.is_gtk_application_prefer_dark_theme() == dark => {}
        Some(dark) => settings.set_gtk_application_prefer_dark_theme(dark),
        // No preference: what the theme and settings.ini say, undoing an earlier Light or Dark.
        None => settings.reset_property(PREFER_DARK),
    }
    follow_with_theme(settings, dark);
    WROTE.with(|w| w.set(Some(settings.is_gtk_application_prefer_dark_theme())));
    WRITING.with(|w| w.set(false));
}

/// The desktop's theme where it draws light or dark as asked, else GTK's own theme, which has both.
fn follow_with_theme(settings: &gtk::Settings, dark: Option<bool>) {
    if STOOD_IN.with(|s| s.replace(false)) {
        settings.reset_property(THEME);
    }
    let name = settings.gtk_theme_name().unwrap_or_default();
    if let Some(theme) = stand_in(dark, theme_is_dark(), &name) {
        STOOD_IN.with(|s| s.set(true));
        settings.set_gtk_theme_name(Some(theme));
    }
}

/// The theme to use in place of `name`, when that one is drawn in the other brightness. High contrast stays high contrast.
fn stand_in(want: Option<bool>, is: Option<bool>, name: &str) -> Option<&'static str> {
    if want.is_none() || is.is_none() || want == is {
        return None;
    }
    let own = if name.starts_with("HighContrast") { "HighContrast" } else { "Adwaita" };
    (name != own).then_some(own)
}

/// Whether the theme in use draws lists dark; `None` for one that does not name its colours.
fn theme_is_dark() -> Option<bool> {
    let path = gtk::WidgetPath::new();
    path.append_type(gtk::Window::static_type());
    let style = gtk::StyleContext::new();
    style.set_path(&path);
    let c = style.lookup_color("theme_base_color")?;
    Some(0.2126 * c.red() + 0.7152 * c.green() + 0.0722 * c.blue() < 0.5)
}

/// The settings portal, made (and subscribed to) on first use; `None` where there is none.
fn portal() -> Option<gio::DBusProxy> {
    if let Some(p) = PORTAL.with(|p| p.borrow().clone()) {
        return Some(p);
    }
    if TRIED.with(|t| t.replace(true)) {
        return None;
    }
    let proxy = gio::DBusProxy::for_bus_sync(
        gio::BusType::Session,
        gio::DBusProxyFlags::DO_NOT_LOAD_PROPERTIES,
        None,
        PORTAL_NAME,
        PORTAL_PATH,
        PORTAL_SETTINGS,
        None::<&gio::Cancellable>,
    )
    .map_err(|e| tracing::debug!("no settings portal: {e}"))
    .ok()?;
    proxy.connect_local("g-signal", false, |args| {
        let signal = args.get(2)?.get::<String>().ok()?;
        let params = args.get(3)?.get::<glib::Variant>().ok()?;
        if signal != "SettingChanged" || params.n_children() != 3 {
            return None;
        }
        let (ns, key) = (params.child_value(0), params.child_value(1));
        if ns.str() == Some(NAMESPACE) && key.str() == Some(ACCENT) {
            accent_changed();
        }
        if ns.str() != Some(NAMESPACE) || key.str() != Some(KEY) || !FOLLOW.with(Cell::get) {
            return None;
        }
        if let Some(settings) = gtk::Settings::default() {
            want(&settings, scheme_in(&params.child_value(2)).and_then(prefers_dark));
        }
        None
    });
    PORTAL.with(|p| *p.borrow_mut() = Some(proxy.clone()));
    Some(proxy)
}

/// The desktop's `org.freedesktop.appearance` setting `key` now: `ReadOne` (portal version 2), else the older `Read`.
fn read(proxy: &gio::DBusProxy, key: &str) -> Option<glib::Variant> {
    let args = (NAMESPACE, key).to_variant();
    ["ReadOne", "Read"].into_iter().find_map(|method| {
        proxy
            .call_sync(method, Some(&args), gio::DBusCallFlags::NONE, READ_TIMEOUT_MS, None::<&gio::Cancellable>)
            .map_err(|e| tracing::debug!("settings portal {method} {key}: {e}"))
            .ok()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn color_scheme_values() {
        assert_eq!(prefers_dark(0), None);
        assert_eq!(prefers_dark(1), Some(true));
        assert_eq!(prefers_dark(2), Some(false));
        assert_eq!(prefers_dark(7), None);
    }

    #[test]
    fn only_a_different_value_is_answered() {
        assert!(someone_elses(false, Some(false), true));
        assert!(!someone_elses(false, Some(true), true), "Mini's own value, told late");
        assert!(!someone_elses(true, Some(false), true), "while Mini writes");
    }

    #[test]
    fn a_theme_of_one_brightness_is_stood_in_for() {
        assert_eq!(stand_in(Some(true), Some(false), "Yaru"), Some("Adwaita"));
        assert_eq!(stand_in(Some(false), Some(true), "Arc-Dark"), Some("Adwaita"));
        assert_eq!(stand_in(Some(true), Some(false), "HighContrastLight"), Some("HighContrast"));
        assert_eq!(stand_in(Some(true), Some(true), "Yaru-dark"), None, "it follows");
        assert_eq!(stand_in(None, Some(true), "Arc-Dark"), None, "the desktop decides");
        assert_eq!(stand_in(Some(true), None, "Odd"), None, "a theme that does not say");
        assert_eq!(stand_in(Some(true), Some(false), "Adwaita"), None, "nothing better to take");
    }

    #[test]
    fn gnomes_own_setting_is_read_without_a_portal() {
        assert_eq!(gnome_dark("prefer-dark"), Some(true));
        assert_eq!(gnome_dark("prefer-light"), Some(false));
        assert_eq!(gnome_dark("default"), None);
        assert_eq!(gnome_accent("orange"), Some([0xed, 0x5b, 0x00]));
        assert_eq!(gnome_accent("unknown"), None);
    }

    #[test]
    fn the_portals_accent_is_three_parts_from_0_to_1() {
        let boxed = (glib::Variant::from_variant(&(1.0f64, 0.5f64, 0.0f64).to_variant()),).to_variant();
        assert_eq!(accent_in(&boxed), Some([255, 128, 0]));
        assert_eq!(accent_in(&(-1.0f64, -1.0f64, -1.0f64).to_variant()), None, "no accent chosen");
        assert_eq!(accent_in(&1u32.to_variant()), None);
    }

    #[test]
    fn scheme_found_inside_either_reply_shape() {
        let one = (1u32.to_variant(),).to_variant(); // ReadOne: (v); a Variant in a tuple is boxed as `v`
        assert_eq!(scheme_in(&one), Some(1));
        let old = (glib::Variant::from_variant(&glib::Variant::from_variant(&2u32.to_variant())),).to_variant(); // Read: (v) of v
        assert_eq!(scheme_in(&old), Some(2));
        assert_eq!(scheme_in(&glib::Variant::from_variant(&old)), None);
        assert_eq!(scheme_in(&(1u32, 2u32).to_variant()), None);
        assert_eq!(scheme_in(&"dark".to_variant()), None);
    }
}
