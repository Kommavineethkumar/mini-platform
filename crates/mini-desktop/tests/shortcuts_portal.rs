//! System-wide shortcuts on Wayland: the real portal backend against a stand-in for `org.freedesktop.portal.GlobalShortcuts` on a
//! private session bus. The stand-in keeps the portal's rule that one session binds shortcuts once, so this fails if two of Mini's
//! shortcuts (search, the menu bar window, voice) ever share a session, or a changed key binds in the old one.
//!
//! Without `dbus-daemon` it says so and passes.
#![cfg(target_os = "linux")]

use mini_desktop::shortcuts::{Emit, Note, Shortcuts};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use zbus::message::Header;
use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

type Props = HashMap<String, OwnedValue>;

/// What the stand-in was asked: each open session's shortcuts, by session, as `(id, description, trigger)`.
#[derive(Default, Clone)]
struct Book(Arc<Mutex<HashMap<String, Vec<(String, String, String)>>>>);

impl Book {
    fn all(&self) -> Vec<(String, String, String)> {
        let mut v: Vec<_> = self.0.lock().unwrap().values().flatten().cloned().collect();
        v.sort();
        v
    }
    fn session_of(&self, id: &str) -> Option<String> {
        self.0.lock().unwrap().iter().find(|(_, s)| s.iter().any(|x| x.0 == id)).map(|(k, _)| k.clone())
    }
}

struct Session(Book, String);
#[zbus::interface(name = "org.freedesktop.portal.Session")]
impl Session {
    fn close(&self) {
        self.0 .0.lock().unwrap().remove(&self.1);
    }
}

fn text(p: &Props, key: &str) -> String {
    p.get(key).and_then(|v| v.try_clone().ok()).and_then(|v| String::try_from(v).ok()).unwrap_or_default()
}

struct Portal(Book);
impl Portal {
    async fn answer(&self, c: &zbus::Connection, h: &Header<'_>, options: &Props, code: u32, results: HashMap<&str, Value<'_>>) -> OwnedObjectPath {
        let sender = h.sender().expect("a sender").to_owned();
        let who = sender.as_str().trim_start_matches(':').replace('.', "_");
        let path = OwnedObjectPath::try_from(format!("/org/freedesktop/portal/desktop/request/{who}/{}", text(options, "handle_token"))).unwrap();
        c.emit_signal(Some(sender.as_str()), &path, "org.freedesktop.portal.Request", "Response", &(code, results)).await.unwrap();
        path
    }
}

#[zbus::interface(name = "org.freedesktop.portal.GlobalShortcuts")]
impl Portal {
    #[zbus(property, name = "version")]
    fn version(&self) -> u32 {
        2
    }
    async fn create_session(&self, options: Props, #[zbus(header)] h: Header<'_>, #[zbus(connection)] c: &zbus::Connection) -> OwnedObjectPath {
        let path = format!("/org/freedesktop/portal/desktop/session/test/{}", text(&options, "session_handle_token"));
        self.0 .0.lock().unwrap().insert(path.clone(), Vec::new());
        c.object_server().at(path.as_str(), Session(self.0.clone(), path.clone())).await.unwrap();
        self.answer(c, &h, &options, 0, HashMap::from([("session_handle", Value::from(path))])).await
    }
    async fn bind_shortcuts(&self, session: OwnedObjectPath, shortcuts: Vec<(String, Props)>, _parent: String, options: Props, #[zbus(header)] h: Header<'_>, #[zbus(connection)] c: &zbus::Connection) -> OwnedObjectPath {
        let ok = {
            let mut book = self.0 .0.lock().unwrap();
            match book.get_mut(session.as_str()) {
                Some(bound) if bound.is_empty() => {
                    bound.extend(shortcuts.iter().map(|(id, p)| (id.clone(), text(p, "description"), text(p, "preferred_trigger"))));
                    true
                }
                _ => false,
            }
        };
        self.answer(c, &h, &options, if ok { 0 } else { 2 }, HashMap::new()).await
    }
    async fn list_shortcuts(&self, session: OwnedObjectPath, options: Props, #[zbus(header)] h: Header<'_>, #[zbus(connection)] c: &zbus::Connection) -> OwnedObjectPath {
        let bound: Vec<(String, HashMap<String, Value<'_>>)> = self.0 .0.lock().unwrap().get(session.as_str()).cloned().unwrap_or_default().into_iter().map(|(id, _, _)| (id, HashMap::new())).collect();
        self.answer(c, &h, &options, 0, HashMap::from([("shortcuts", Value::from(bound))])).await
    }
}

/// The private bus, stopped however the test ends.
struct Bus(std::process::Child);
impl Drop for Bus {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn next_result(rx: &Receiver<Note>) -> serde_json::Value {
    let end = Instant::now() + Duration::from_secs(10);
    while let Ok(n) = rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
        if let Note::Result(v) = n {
            return v;
        }
    }
    panic!("no answer to the registration")
}

fn until(what: &str, f: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(5);
    while !f() {
        assert!(Instant::now() < end, "timed out: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn every_shortcut_has_its_own_session_and_a_changed_or_removed_one_leaves_none_behind() {
    let Ok(bus) = Command::new("dbus-daemon").args(["--session", "--nofork", "--print-address"]).stdout(Stdio::piped()).spawn() else {
        eprintln!("skipped: needs dbus-daemon");
        return;
    };
    let mut bus = Bus(bus);
    let mut address = String::new();
    BufReader::new(bus.0.stdout.take().unwrap()).read_line(&mut address).unwrap();
    // The only test in this file, so the environment is its own.
    std::env::set_var("DBUS_SESSION_BUS_ADDRESS", address.trim());
    std::env::set_var("XDG_SESSION_TYPE", "wayland");
    let book = Book::default();
    let server = zbus::blocking::connection::Builder::session().unwrap().name("org.freedesktop.portal.Desktop").unwrap().serve_at("/org/freedesktop/portal/desktop", Portal(book.clone())).unwrap().build().unwrap();

    let (tx, rx) = channel::<Note>();
    let tx = Mutex::new(tx);
    let emit: Emit = Arc::new(move |n| {
        let _ = tx.lock().unwrap().send(n);
    });
    let mut s = Shortcuts::for_session(emit);
    for (name, keys) in [("palette", "Control+Shift+KeyK"), ("menubar", "Control+Alt+KeyJ"), ("voice", "Control+Alt+Shift+Super+KeyM")] {
        s.register(name, keys);
        assert_eq!(next_result(&rx), serde_json::json!({ "name": name, "ok": true }));
    }
    let named = |id: &str, says: &str, keys: &str| (id.to_string(), says.to_string(), keys.to_string());
    let (menubar, palette, voice) = (named("menubar", "Open Mini's menu bar window", "CTRL+ALT+j"), named("palette", "Search in Mini", "CTRL+SHIFT+k"), named("voice", "Talk to Mini (hold to speak)", "CTRL+ALT+SHIFT+LOGO+m"));
    assert_eq!(book.all(), [menubar, palette.clone(), voice.clone()], "each says what it does");

    // A press reaches Mini under its name.
    let press = |id: &str| {
        let session = OwnedObjectPath::try_from(book.session_of(id).unwrap()).unwrap();
        server.emit_signal(None::<&str>, "/org/freedesktop/portal/desktop", "org.freedesktop.portal.GlobalShortcuts", "Activated", &(session, id, 1u64, HashMap::<&str, Value<'_>>::new())).unwrap();
    };
    press("menubar");
    assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), Note::Fired { name: "menubar".into(), down: true });

    // Changing the key binds it anew and closes what it had.
    s.register("menubar", "Control+Shift+KeyJ");
    assert_eq!(next_result(&rx), serde_json::json!({ "name": "menubar", "ok": true }));
    until("the earlier binding closes", || book.all() == [named("menubar", "Open Mini's menu bar window", "CTRL+SHIFT+j"), palette.clone(), voice.clone()]);
    press("menubar");
    assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), Note::Fired { name: "menubar".into(), down: true });

    s.unregister("menubar");
    until("a removed key is let go", || book.all() == [palette.clone(), voice.clone()]);
    drop(server);
}
