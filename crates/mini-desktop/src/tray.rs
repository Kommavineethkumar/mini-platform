//! The icon of background Mini: a menu-bar extra on macOS (`NSStatusItem`), a notification-area icon on Windows
//! (`Shell_NotifyIcon`), a StatusNotifierItem on Linux (D-Bus), all through the `tray-icon` crate (MIT or Apache-2.0).
//!
//! * The icon exists exactly while background Mini is on (`app.rs` creates and drops it from the snapshot), and the app never
//!   offers a way to hide it: the person who wants it gone turns the setting off, which also lets Mini quit with its last window.
//! * A click on the icon opens the popover under it (macOS and Windows: left click; the right click shows the menu). Linux: the
//!   host's "activate", usually the left click, opens the main window, and the menu has the host's own gesture.
//! * It says two things at a glance, both pictures of the one mark (`crate::icon::tray_rgba_showing`): what Mini is doing (its
//!   face: at work, paused) and that something needs the person (a dot in the corner). With the lab `labs.unfold` on it moves from
//!   one to the other (`crate::tray_motion`), and rests between.
//! * The menu is [`crate::background::menu_model`] drawn as native items; the tooltip is the constant `Mini`.
//! * Linux uses the pure-Rust `ksni` backend of `tray-icon` (a D-Bus StatusNotifierItem), so there is no libappindicator to load. It
//!   needs a tray host on the session bus (KDE, XFCE, Cinnamon, MATE, Budgie, and GNOME with the AppIndicator extension):
//!   [`host_available`] asks, and Settings greys the option out with the reason when there is none.

use crate::app::UserEvent;
use crate::background::{menu_model, MenuEntry, TrayCommand, TOOLTIP};
use crate::glance::TrayLook;
use crate::tray_motion::{Moves, TrayMotion};
use mini_host::background::Snapshot;
use mini_host::os::Os;
use std::sync::Mutex;
use std::time::Instant;
use tao::event_loop::EventLoopProxy;
use tray_icon::menu::{Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

/// The one icon.
pub struct Tray {
    icon: TrayIcon,
    shown: Vec<MenuEntry>,
    motion: TrayMotion,
    moves: Moves,
    /// When the next picture is due; `None` while the icon rests.
    due: Option<Instant>,
    /// The picture on the icon now.
    drawn: Vec<u8>,
}

impl Tray {
    /// Create the icon. Must run on the main thread, after the event loop has started (macOS and Windows need that).
    pub fn new(proxy: &EventLoopProxy<UserEvent>, snap: &Snapshot) -> Result<Tray, String> {
        install_handlers(proxy);
        let (rgba, side, template) = crate::icon::tray_rgba();
        let icon = Icon::from_rgba(rgba.clone(), side, side).map_err(|e| format!("The tray icon image is invalid: {e}"))?;
        let entries = menu_model(snap);
        let menu = build_menu(&entries);
        let b = TrayIconBuilder::new().with_id("mini").with_tooltip(TOOLTIP);
        // The item's name in the desktop's own tray settings (KDE lists hidden entries by it). A title is text beside the
        // icon on macOS, and nothing on Windows.
        #[cfg(target_os = "linux")]
        let b = b.with_title(TOOLTIP).with_tooltip("");
        // `with_icon_as_template` is deprecated on macOS in favour of a macOS-only method; this one exists on every OS.
        #[allow(deprecated)]
        let b = b.with_icon(icon).with_icon_as_template(template);
        let built = b
            .with_menu(Box::new(menu))
            .with_menu_on_left_click(false)
            .with_menu_on_right_click(true)
            .build()
            .map_err(|e| format!("Mini could not put its icon in the {}: {e}", area_name()))?;
        Ok(Tray { icon: built, shown: entries, motion: TrayMotion::at(TrayLook::default(), Instant::now()), moves: Moves::Still, due: None, drawn: rgba })
    }

    /// Where the icon is on screen (physical), when the system says: Linux trays never do.
    pub fn rect(&self) -> Option<(f64, f64, f64, f64)> {
        let r = self.icon.rect()?;
        (r.size.width > 0 && r.size.height > 0).then(|| (r.position.x, r.position.y, f64::from(r.size.width), f64::from(r.size.height)))
    }

    /// Redraw the menu when the snapshot changed what it says.
    pub fn update(&mut self, snap: &Snapshot) {
        let entries = menu_model(snap);
        if entries != self.shown {
            self.icon.set_menu(Some(Box::new(build_menu(&entries))));
            self.shown = entries;
        }
    }

    /// What the icon has to say: Mini's face and the mark that requests are waiting (crate::glance). The tooltip stays the constant.
    pub fn set_look(&mut self, look: TrayLook) {
        if look != self.motion.look() {
            self.motion.say(look, self.moves, Instant::now());
            self.draw();
        }
    }

    pub fn look(&self) -> TrayLook {
        self.motion.look()
    }

    /// How much the icon may move from now on.
    pub fn set_moves(&mut self, moves: Moves) {
        if moves != self.moves {
            self.moves = moves;
            self.draw();
        }
    }

    /// The person pressed the icon.
    pub fn press(&mut self) {
        if self.moves != Moves::Still {
            self.motion.press(Instant::now());
            self.draw();
        }
    }

    /// The event loop woke up: put the next picture on the icon when it is due. Says when to come back; `None`: the icon rests.
    pub fn tick(&mut self, now: Instant) -> Option<Instant> {
        if self.due.is_some_and(|t| t <= now) {
            self.draw();
        }
        self.due
    }

    /// Whether a picture is due at `now`.
    pub fn is_due(&self, now: Instant) -> bool {
        self.due.is_some_and(|t| t <= now)
    }

    /// Draw the icon as it is now.
    fn draw(&mut self) {
        let now = Instant::now();
        self.due = self.motion.next(self.moves, now);
        let look = self.motion.look();
        let (rgba, side, _) = match self.motion.frame(self.moves, now) {
            Some(pose) => crate::icon::tray_rgba_posed(look, &pose),
            None => crate::icon::tray_rgba_showing(look),
        };
        if rgba == self.drawn {
            return;
        }
        match Icon::from_rgba(rgba.clone(), side, side) {
            // The icon keeps the template flag it was built with.
            Ok(icon) => match self.icon.set_icon(Some(icon)) {
                Ok(()) => self.drawn = rgba,
                Err(e) => tracing::warn!("could not redraw the {} icon: {e}", area_name()),
            },
            Err(e) => tracing::warn!("the redrawn tray icon image is invalid: {e}"),
        }
    }

    /// The text of the menu now, for tests and the log.
    #[allow(dead_code)]
    pub fn entries(&self) -> &[MenuEntry] {
        &self.shown
    }
}

/// How much the icon may move now: as much as this system's tray is good for, while the lab is on and nobody asks for less.
pub fn moves(pref: crate::unfold_dock::Pref) -> Moves {
    if crate::platform::may_move(pref) {
        Moves::of_system(Os::current(), std::env::var("MINI_TRAY_MOTION").ok().as_deref())
    } else {
        Moves::Still
    }
}

pub fn area_name() -> &'static str {
    match Os::current() {
        Os::Mac => "menu bar",
        Os::Windows => "notification area",
        Os::Linux => "system tray",
    }
}

fn build_menu(entries: &[MenuEntry]) -> Menu {
    let menu = Menu::new();
    for e in entries {
        match e {
            MenuEntry::Item { command, label } => {
                let _ = menu.append(&MenuItem::with_id(MenuId::new(command.id()), label, true, None));
            }
            MenuEntry::Info(text) => {
                let _ = menu.append(&MenuItem::new(text, false, None));
            }
            MenuEntry::Separator => {
                let _ = menu.append(&PredefinedMenuItem::separator());
            }
        }
    }
    menu
}

/// Route icon and menu events to the event loop. The handlers are process-wide in `tray-icon`; installing them again replaces them.
fn install_handlers(proxy: &EventLoopProxy<UserEvent>) {
    let click = Mutex::new(proxy.clone());
    TrayIconEvent::set_event_handler(Some(move |e: TrayIconEvent| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, position, .. } = e {
            // A StatusNotifierItem never says where its icon is, and Wayland lets no window choose its place, so there is
            // nothing to hang the popover from: the click opens Mini, as in other apps.
            if Os::current().is_linux() {
                let _ = click.lock().unwrap_or_else(|p| p.into_inner()).send_event(UserEvent::Tray(TrayCommand::Open));
                return;
            }
            let w = rect.size.width as f64;
            let h = rect.size.height as f64;
            let (x, y, w, h) = if w > 0.0 && h > 0.0 {
                (rect.position.x, rect.position.y, w, h)
            } else {
                (position.x - 12.0, position.y - 12.0, 24.0, 24.0)
            };
            let _ = click.lock().unwrap_or_else(|p| p.into_inner()).send_event(UserEvent::TrayPopover { x, y, w, h });
        }
    }));
    let menu = Mutex::new(proxy.clone());
    MenuEvent::set_event_handler(Some(move |e: MenuEvent| {
        if let Some(cmd) = TrayCommand::from_id(e.id().as_ref()) {
            let _ = menu.lock().unwrap_or_else(|p| p.into_inner()).send_event(UserEvent::Tray(cmd));
        }
    }));
}

/// Is there something to show an icon in? macOS and Windows always have a menu bar or notification area. Linux needs a
/// StatusNotifierWatcher on the session bus; `MINI_TRAY_HOST=assume` skips the question (tests under a bare session bus) and
/// `MINI_TRAY_HOST=none` answers no (to see the disabled option).
pub fn host_available() -> Result<(), String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        match std::env::var("MINI_TRAY_HOST").ok().as_deref() {
            Some("assume") => return Ok(()),
            Some("none") => return Err(crate::background::no_tray_host(mini_host::linux_desktop::Desktop::current())),
            _ => {}
        }
        if linux_watcher_present() {
            Ok(())
        } else {
            Err(crate::background::no_tray_host(mini_host::linux_desktop::Desktop::current()))
        }
    }
}

/// The program that draws a tray owns one of these names.
#[cfg(target_os = "linux")]
const WATCHERS: [&str; 2] = ["org.kde.StatusNotifierWatcher", "org.freedesktop.StatusNotifierWatcher"];

/// How long a start at login waits for the panel.
#[cfg(target_os = "linux")]
pub const LOGIN_WAIT: std::time::Duration = std::time::Duration::from_secs(10);

/// Wait for the tray host at most `for_at_most`: at login Mini can start before the panel does, and would open a window
/// it was asked not to open.
#[cfg(target_os = "linux")]
pub fn wait_for_host(for_at_most: std::time::Duration) -> Result<(), String> {
    let end = std::time::Instant::now() + for_at_most;
    loop {
        match host_available() {
            Err(_) if std::time::Instant::now() < end => std::thread::sleep(std::time::Duration::from_millis(250)),
            answer => return answer,
        }
    }
}

/// Tell the event loop whenever a tray host comes or goes (the GNOME extension is turned on, the panel restarts), so the
/// icon comes up and Settings stops saying there is no tray, without a restart of Mini. One thread for the process.
#[cfg(target_os = "linux")]
pub fn watch_host(proxy: EventLoopProxy<UserEvent>) {
    let watch = move || -> zbus::Result<()> {
        let conn = zbus::blocking::Connection::session()?;
        let rule = zbus::MatchRule::builder().msg_type(zbus::message::Type::Signal).sender("org.freedesktop.DBus")?.interface("org.freedesktop.DBus")?.member("NameOwnerChanged")?.build();
        for msg in zbus::blocking::MessageIterator::for_match_rule(rule, &conn, Some(64))? {
            let Ok((name, _old, _new)) = msg?.body().deserialize::<(String, String, String)>() else { continue };
            if WATCHERS.contains(&name.as_str()) && proxy.send_event(UserEvent::TrayHost).is_err() {
                break;
            }
        }
        Ok(())
    };
    let started = std::thread::Builder::new().name("mini-tray-host".into()).spawn(move || {
        if let Err(e) = watch() {
            tracing::debug!("not watching for a system tray: {e}");
        }
    });
    if let Err(e) = started {
        tracing::debug!("not watching for a system tray: {e}");
    }
}

/// Does the session bus have a StatusNotifierWatcher (the program that draws the tray)?
#[cfg(target_os = "linux")]
fn linux_watcher_present() -> bool {
    use zbus::blocking::{fdo::DBusProxy, Connection};
    let Ok(conn) = Connection::session() else { return false };
    let Ok(bus) = DBusProxy::new(&conn) else { return false };
    WATCHERS.iter().any(|name| {
        zbus::names::BusName::try_from(*name).ok().and_then(|n| bus.name_has_owner(n).ok()).unwrap_or(false)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_area_has_a_name() {
        assert!(["menu bar", "notification area", "system tray"].contains(&area_name()));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_env_override_decides_the_tray_host() {
        // single-threaded env use: this is the only test that touches MINI_TRAY_HOST
        std::env::set_var("MINI_TRAY_HOST", "assume");
        assert!(host_available().is_ok());
        std::env::set_var("MINI_TRAY_HOST", "none");
        assert!(host_available().unwrap_err().contains("tray"));
        std::env::remove_var("MINI_TRAY_HOST");
    }
}
