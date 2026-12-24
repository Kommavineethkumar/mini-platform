//! Linux: the freedesktop Notifications specification over the session bus (`org.freedesktop.Notifications`), through `zbus`
//! (already a dependency for the GlobalShortcuts portal and the keystore; `notify-rust` would add a second D-Bus stack and a
//! larger tree for the same four calls). Works with GNOME Shell, KDE Plasma, dunst, mako, swaync, xfce4-notifyd.
//!
//! * `Notify` with `replaces_id` updates a banner in place (coalescing); a `default` action makes the banner clickable
//!   (`ActionInvoked` signal), when the server lists the `actions` capability.
//! * Hints: `desktop-entry` = `mini` (the `.desktop` file, which gives the server the icon and the "Mini" entry in its settings),
//!   `urgency` 2 for urgent, `x-mini-id` for debugging. No `category`: none of the specification's fits an approval or a
//!   finished run. Where the icon theme has no `mini` (an AppImage, a tarball in a folder of its own) the picture itself goes along.
//! * A server that lists `body-markup` reads `&` and `<` in the body as markup, so they are escaped for it.
//! * Do Not Disturb: KDE exposes `Inhibited` on the same interface; GNOME's is the `show-banners` key of
//!   `org.gnome.desktop.notifications`, read with `gsettings`. Anything else is "cannot tell" (`None`).

use super::{Backend, OnClick, Permission};
use mini_host::delivery::Notification;
use mini_host::linux_desktop::Desktop;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use zbus::blocking::Connection;
use zbus::zvariant::Value;

const DEST: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";

#[derive(Default)]
struct Ids {
    /// Ours -> the server's.
    forward: HashMap<String, u32>,
    back: HashMap<u32, String>,
}

pub struct LinuxBackend {
    conn: Connection,
    ids: Arc<Mutex<Ids>>,
    actions: bool,
    body: bool,
    markup: bool,
}

/// The body for a server that reads markup: what an app or a page wrote is shown as it is, never as bold or a link.
fn escape_markup(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Does the icon theme have Mini's icon? Looked up in the folders every theme falls back to (`hicolor`).
fn icon_installed(get: &dyn Fn(&str) -> Option<std::ffi::OsString>) -> bool {
    let sizes = ["scalable", "512x512", "256x256", "128x128", "64x64", "48x48", "32x32"];
    let hicolor = mini_host::linux_desktop::data_dirs(get, "icons/hicolor");
    let pixmaps = std::path::Path::new("/usr/share/pixmaps");
    hicolor.iter().any(|d| sizes.iter().any(|s| ["svg", "png"].iter().any(|kind| d.join(s).join("apps/mini").with_extension(kind).is_file())))
        || ["svg", "png"].iter().any(|kind| pixmaps.join("mini").with_extension(kind).is_file())
}

/// The `image-data` hint: width, height, bytes in a row, alpha, bits per sample, channels, pixels.
fn image_data() -> Value<'static> {
    let (rgba, side) = crate::icon::window_rgba();
    let side = side as i32;
    Value::from((side, side, side * 4, true, 8i32, 4i32, rgba.to_vec()))
}

/// `gsettings get org.gnome.desktop.notifications show-banners` prints `true` or `false`; banners off means Do Not Disturb.
pub fn parse_show_banners(out: &str) -> Option<bool> {
    match out.trim() {
        "true" => Some(false),
        "false" => Some(true),
        _ => None,
    }
}

impl LinuxBackend {
    /// Connect to the session bus.
    pub fn connect_session(on_click: OnClick) -> Result<LinuxBackend, String> {
        let conn = Connection::session().map_err(|e| format!("There is no D-Bus session bus ({e})."))?;
        Self::connect(conn, on_click)
    }

    /// Wait until a notification service is on the session bus. At login Mini can be there first, and a small desktop may start
    /// its service much later. `false` when there is no bus to wait on.
    pub fn wait_for_service(conn: &Connection) -> bool {
        let watch = || -> zbus::Result<()> {
            let rule = zbus::MatchRule::builder().msg_type(zbus::message::Type::Signal).sender("org.freedesktop.DBus")?.interface("org.freedesktop.DBus")?.member("NameOwnerChanged")?.arg(0, DEST)?.build();
            let mut changes = zbus::blocking::MessageIterator::for_match_rule(rule, conn, Some(8))?;
            // It may have come up between the refusal and the subscription.
            while !zbus::blocking::fdo::DBusProxy::new(conn)?.name_has_owner(zbus::names::BusName::try_from(DEST)?)? {
                changes.next().ok_or(zbus::Error::InputOutput(Arc::new(std::io::ErrorKind::BrokenPipe.into())))??;
            }
            Ok(())
        };
        watch().map_err(|e| tracing::debug!("not waiting for a notification service: {e}")).is_ok()
    }

    /// Use a given connection (tests use a private bus).
    pub fn connect(conn: Connection, on_click: OnClick) -> Result<LinuxBackend, String> {
        let caps: Vec<String> = conn
            .call_method(Some(DEST), PATH, Some(DEST), "GetCapabilities", &())
            .map_err(|e| format!("No notification service answered on D-Bus ({e})."))?
            .body()
            .deserialize()
            .map_err(|e| format!("The notification service sent an unexpected answer ({e})."))?;
        let ids = Arc::new(Mutex::new(Ids::default()));
        let b = LinuxBackend { conn: conn.clone(), ids: ids.clone(), actions: caps.iter().any(|c| c == "actions"), body: caps.iter().any(|c| c == "body"), markup: caps.iter().any(|c| c == "body-markup") };
        // Signals: a click (`ActionInvoked`) and a closed banner (`NotificationClosed`). One thread, ends with the process.
        let rule = zbus::MatchRule::builder().msg_type(zbus::message::Type::Signal).interface(DEST).map_err(|e| e.to_string())?.build();
        let iter = zbus::blocking::MessageIterator::for_match_rule(rule, &conn, Some(64)).map_err(|e| e.to_string())?;
        std::thread::Builder::new()
            .name("mini-notify-signals".into())
            .spawn(move || {
                for msg in iter {
                    let Ok(msg) = msg else { continue };
                    let hdr = msg.header();
                    match hdr.member().map(|m| m.as_str()) {
                        // Comes just before the click it belongs to, and lets Mini's window come to the front on Wayland.
                        Some("ActivationToken") => {
                            if let Ok((sid, token)) = msg.body().deserialize::<(u32, String)>() {
                                if ids.lock().unwrap_or_else(|e| e.into_inner()).back.contains_key(&sid) {
                                    mini_host::linux_desktop::offer_activation(&token);
                                }
                            }
                        }
                        Some("ActionInvoked") => {
                            if let Ok((sid, _action)) = msg.body().deserialize::<(u32, String)>() {
                                let ours = ids.lock().unwrap_or_else(|e| e.into_inner()).back.get(&sid).cloned();
                                if let Some(id) = ours {
                                    on_click(&id);
                                }
                            }
                        }
                        Some("NotificationClosed") => {
                            if let Ok((sid, _reason)) = msg.body().deserialize::<(u32, u32)>() {
                                let mut i = ids.lock().unwrap_or_else(|e| e.into_inner());
                                if let Some(ours) = i.back.remove(&sid) {
                                    i.forward.remove(&ours);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(b)
    }

    fn server_inhibited(&self) -> Option<bool> {
        let r = self.conn.call_method(Some(DEST), PATH, Some("org.freedesktop.DBus.Properties"), "Get", &(DEST, "Inhibited")).ok()?;
        let v: zbus::zvariant::OwnedValue = r.body().deserialize().ok()?;
        bool::try_from(v).ok()
    }
}

impl Backend for LinuxBackend {
    fn name(&self) -> &'static str {
        "freedesktop"
    }
    fn authorize(&self) -> Permission {
        self.permission()
    }
    fn permission(&self) -> Permission {
        // There is no per-app permission in the specification: a running service means notifications can be shown.
        match self.conn.call_method(Some(DEST), PATH, Some(DEST), "GetServerInformation", &()) {
            Ok(_) => Permission::Authorized,
            Err(e) => Permission::Unavailable(format!("No notification service is running ({e}).")),
        }
    }
    fn show(&self, n: &Notification) -> Result<(), String> {
        let replaces = if n.replaces { self.ids.lock().unwrap_or_else(|e| e.into_inner()).forward.get(&n.id).copied().unwrap_or(0) } else { 0 };
        let mut hints: HashMap<&str, Value<'_>> = HashMap::new();
        hints.insert("desktop-entry", Value::from("mini"));
        hints.insert("urgency", Value::U8(if n.urgent { 2 } else { 1 }));
        if !icon_installed(&|k| std::env::var_os(k)) {
            hints.insert("image-data", image_data());
        }
        hints.insert("x-mini-id", Value::from(n.id.as_str()));
        let actions: Vec<&str> = if self.actions { vec!["default", "Open Mini"] } else { Vec::new() };
        // A server without `body` shows the summary only: put the line there.
        let (summary, body) = if self.body { (n.title.clone(), if self.markup { escape_markup(&n.body) } else { n.body.clone() }) } else { (format!("{}: {}", n.title, n.body), String::new()) };
        let reply = self
            .conn
            .call_method(Some(DEST), PATH, Some(DEST), "Notify", &("Mini", replaces, "mini", summary, body, actions, hints, -1i32))
            .map_err(|e| format!("The notification service refused it ({e})."))?;
        let sid: u32 = reply.body().deserialize().map_err(|e| e.to_string())?;
        let mut i = self.ids.lock().unwrap_or_else(|e| e.into_inner());
        i.forward.insert(n.id.clone(), sid);
        i.back.insert(sid, n.id.clone());
        Ok(())
    }
    fn close(&self, id: &str) {
        let sid = self.ids.lock().unwrap_or_else(|e| e.into_inner()).forward.get(id).copied();
        if let Some(sid) = sid {
            let _ = self.conn.call_method(Some(DEST), PATH, Some(DEST), "CloseNotification", &(sid,));
        }
    }
    fn dnd(&self) -> Option<bool> {
        if let Some(v) = self.server_inhibited() {
            return Some(v);
        }
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default().to_ascii_lowercase();
        if desktop.contains("gnome") || desktop.contains("unity") || desktop.contains("budgie") {
            let out = std::process::Command::new("gsettings").args(["get", "org.gnome.desktop.notifications", "show-banners"]).output().ok()?;
            return parse_show_banners(&String::from_utf8_lossy(&out.stdout));
        }
        None
    }
    fn settings_hint(&self) -> &'static str {
        match Desktop::current() {
            Desktop::Gnome => "Notifications follow your desktop's settings (Settings > Notifications).",
            Desktop::Kde => "Notifications follow your desktop's settings (System Settings > Notifications).",
            Desktop::Gtk | Desktop::Other => "Notifications follow your desktop's notification settings.",
        }
    }
}

#[cfg(test)]
mod tests;
