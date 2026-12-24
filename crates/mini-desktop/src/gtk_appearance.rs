//! Light and dark on Linux: the GTK title bar, menus and WebKitGTK's `prefers-color-scheme` all follow the
//! `gtk-application-prefer-dark-theme` setting, so that one setting is what Mini writes.
//!
//! An explicit Light or Dark sets it. System follows the desktop's own choice, read from the XDG settings portal
//! (`org.freedesktop.appearance` `color-scheme`: 0 no preference, 1 dark, 2 light) and followed live through its
//! `SettingChanged` signal while System is chosen. With no preference, or no portal (older desktops, no D-Bus), the
//! setting goes back to what the GTK theme and `settings.ini` say. GTK is single-threaded: everything here runs on the
//! main thread, where `Native` runs and where the portal's signal is delivered.

use crate::ipc::Appearance;
use gtk::gio::{self, prelude::*};
use gtk::glib;
use gtk::prelude::GtkSettingsExt;
use std::cell::{Cell, RefCell};

const PORTAL_NAME: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const PORTAL_SETTINGS: &str = "org.freedesktop.portal.Settings";
const NAMESPACE: &str = "org.freedesktop.appearance";
const KEY: &str = "color-scheme";
const PREFER_DARK: &str = "gtk-application-prefer-dark-theme";
/// A portal that does not answer within this long is treated as absent: the call blocks the main thread.
const READ_TIMEOUT_MS: i32 = 500;

thread_local! {
    /// What Mini last asked for: `Some(dark)`, or `None` for the desktop's own default. Unset until the shell has said.
    static WANT: Cell<Option<Option<bool>>> = const { Cell::new(None) };
    /// Set while Mini itself writes the setting.
    static WRITING: Cell<bool> = const { Cell::new(false) };
    /// Whether the window follows the desktop (System); the portal's signal is ignored otherwise.
    static FOLLOW: Cell<bool> = const { Cell::new(false) };
    /// The portal proxy, once made: kept so its `SettingChanged` subscription lives as long as the app.
    static PORTAL: RefCell<Option<gio::DBusProxy>> = const { RefCell::new(None) };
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
            let scheme = portal().and_then(|p| read_scheme(&p));
            want(&settings, scheme.and_then(prefers_dark));
        }
    }
}

/// Keep `dark` in force. tao writes the same setting on its own, from the desktop's preference, whenever that changes and
/// whenever a window is built: a person who chose Light would get a dark title bar, dark menus and dark pages around a
/// light Mini. Anything but Mini's own write is therefore answered with Mini's choice.
fn want(settings: &gtk::Settings, dark: Option<bool>) {
    if WANT.with(|w| w.replace(Some(dark))).is_none() {
        settings.connect_gtk_application_prefer_dark_theme_notify(|settings| {
            if WRITING.with(Cell::get) {
                return;
            }
            if let Some(dark) = WANT.with(Cell::get) {
                write(settings, dark);
            }
        });
    }
    write(settings, dark);
}

fn write(settings: &gtk::Settings, dark: Option<bool>) {
    WRITING.with(|w| w.set(true));
    match dark {
        Some(dark) => settings.set_gtk_application_prefer_dark_theme(dark),
        // No preference: what the theme and settings.ini say, undoing an earlier Light or Dark.
        None => settings.reset_property(PREFER_DARK),
    }
    WRITING.with(|w| w.set(false));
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
        if signal != "SettingChanged" || !FOLLOW.with(Cell::get) || params.n_children() != 3 {
            return None;
        }
        let (ns, key) = (params.child_value(0), params.child_value(1));
        if ns.str() != Some(NAMESPACE) || key.str() != Some(KEY) {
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

/// The desktop's `color-scheme` now: `ReadOne` (portal version 2), else the older `Read`.
fn read_scheme(proxy: &gio::DBusProxy) -> Option<u32> {
    let args = (NAMESPACE, KEY).to_variant();
    ["ReadOne", "Read"].into_iter().find_map(|method| {
        proxy
            .call_sync(method, Some(&args), gio::DBusCallFlags::NONE, READ_TIMEOUT_MS, None::<&gio::Cancellable>)
            .map_err(|e| tracing::debug!("settings portal {method}: {e}"))
            .ok()
            .and_then(|reply| scheme_in(&reply))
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
