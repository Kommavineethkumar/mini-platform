//! A mock `org.freedesktop.Notifications` server on a private session bus. Skipped (with a note) when `dbus-daemon` is not
//! installed, so the suite passes on machines without one; the CI image has it.

use super::*;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use zbus::object_server::SignalEmitter;

#[test]
fn gnome_banners_off_means_do_not_disturb() {
    assert_eq!(parse_show_banners("true\n"), Some(false));
    assert_eq!(parse_show_banners("false\n"), Some(true));
    assert_eq!(parse_show_banners("'weird'"), None);
    assert_eq!(parse_show_banners(""), None);
}

#[derive(Debug, Clone, PartialEq)]
struct Call {
    summary: String,
    body: String,
    replaces: u32,
    urgency: u8,
    actions: Vec<String>,
    desktop_entry: String,
    has_category: bool,
}

struct Mock {
    calls: Arc<Mutex<Vec<Call>>>,
    next: u32,
    inhibited: bool,
}

#[zbus::interface(name = "org.freedesktop.Notifications")]
impl Mock {
    fn get_capabilities(&self) -> Vec<String> {
        vec!["body".into(), "actions".into(), "body-markup".into()]
    }
    fn get_server_information(&self) -> (String, String, String, String) {
        ("mock".into(), "mini-tests".into(), "1".into(), "1.2".into())
    }
    #[allow(clippy::too_many_arguments)]
    fn notify(&mut self, _app: String, replaces_id: u32, _icon: String, summary: String, body: String, actions: Vec<String>, hints: HashMap<String, zbus::zvariant::OwnedValue>, _timeout: i32) -> u32 {
        let urgency = hints.get("urgency").and_then(|v| u8::try_from(v.clone()).ok()).unwrap_or(0);
        let desktop_entry = hints.get("desktop-entry").and_then(|v| String::try_from(v.clone()).ok()).unwrap_or_default();
        self.calls.lock().unwrap().push(Call { summary, body, replaces: replaces_id, urgency, actions, desktop_entry, has_category: hints.contains_key("category") });
        if replaces_id != 0 {
            return replaces_id;
        }
        self.next += 1;
        self.next
    }
    fn close_notification(&self, _id: u32) {}
    #[zbus(property)]
    fn inhibited(&self) -> bool {
        self.inhibited
    }
    #[zbus(signal)]
    async fn action_invoked(emitter: &SignalEmitter<'_>, id: u32, action_key: &str) -> zbus::Result<()>;
}

struct Bus(Child);
impl Drop for Bus {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn private_bus() -> Option<(Bus, String)> {
    let mut child = Command::new("dbus-daemon").args(["--session", "--nofork", "--print-address=1"]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut line = String::new();
    BufReader::new(child.stdout.take()?).read_line(&mut line).ok()?;
    let addr = line.trim().to_string();
    (!addr.is_empty()).then_some((Bus(child), addr))
}

fn conn(addr: &str) -> Connection {
    zbus::blocking::connection::Builder::address(addr).unwrap().build().unwrap()
}

fn note(id: &str, replaces: bool, urgent: bool) -> Notification {
    Notification { id: id.into(), title: "Notes".into(), body: "2 approvals waiting".into(), replaces, urgent, level: mini_contract::redaction::Level::Glance, count: 2, group: "approval:".into() }
}

fn wait_for<T>(mut f: impl FnMut() -> Option<T>) -> Option<T> {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if let Some(v) = f() {
            return Some(v);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    None
}

#[test]
fn shows_replaces_in_place_and_routes_a_click_over_a_real_bus() {
    let Some((_bus, addr)) = private_bus() else {
        eprintln!("skipped: dbus-daemon is not installed");
        return;
    };
    let calls = Arc::new(Mutex::new(Vec::new()));
    let server = zbus::blocking::connection::Builder::address(addr.as_str())
        .unwrap()
        .name(DEST)
        .unwrap()
        .serve_at(PATH, Mock { calls: calls.clone(), next: 40, inhibited: false })
        .unwrap()
        .build()
        .unwrap();
    let clicks = Arc::new(Mutex::new(Vec::<String>::new()));
    let c2 = clicks.clone();
    let backend = LinuxBackend::connect(conn(&addr), Arc::new(move |id| c2.lock().unwrap().push(id.to_string()))).expect("connects to the mock");
    assert_eq!(backend.permission(), Permission::Authorized);
    assert_eq!(backend.dnd(), Some(false), "the mock reports Inhibited = false");

    backend.show(&note("n1", false, false)).unwrap();
    backend.show(&note("n1", true, true)).unwrap();
    let got = calls.lock().unwrap().clone();
    assert_eq!(got.len(), 2);
    assert_eq!((got[0].summary.as_str(), got[0].body.as_str(), got[0].replaces, got[0].urgency), ("Notes", "2 approvals waiting", 0, 1));
    assert_eq!(got[0].actions, vec!["default".to_string(), "Open Mini".to_string()]);
    assert_eq!(got[0].desktop_entry, "mini");
    assert!(!got[0].has_category, "it is not a chat message");
    assert_eq!((got[1].replaces, got[1].urgency), (41, 2), "the second call updates the first banner in place and is urgent");

    // The person clicks the banner: the server emits ActionInvoked for the id it handed out.
    server.emit_signal(None::<&str>, PATH, DEST, "ActionInvoked", &(41u32, "default")).unwrap();
    assert_eq!(wait_for(|| clicks.lock().unwrap().first().cloned()).as_deref(), Some("n1"));
    // A click on a banner Mini does not know is ignored.
    server.emit_signal(None::<&str>, PATH, DEST, "ActionInvoked", &(999u32, "default")).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(clicks.lock().unwrap().len(), 1);
}

#[test]
fn a_body_with_markup_characters_is_shown_as_written() {
    let Some((_bus, addr)) = private_bus() else {
        eprintln!("skipped: dbus-daemon is not installed");
        return;
    };
    let calls = Arc::new(Mutex::new(Vec::new()));
    let _server = zbus::blocking::connection::Builder::address(addr.as_str()).unwrap().name(DEST).unwrap().serve_at(PATH, Mock { calls: calls.clone(), next: 0, inhibited: false }).unwrap().build().unwrap();
    let backend = LinuxBackend::connect(conn(&addr), Arc::new(|_| {})).expect("connects to the mock");
    backend.show(&Notification { title: "R&D".into(), body: "a < b && <b>c</b>".into(), ..note("n1", false, false) }).unwrap();
    let got = calls.lock().unwrap().clone();
    assert_eq!((got[0].summary.as_str(), got[0].body.as_str()), ("R&D", "a &lt; b &amp;&amp; &lt;b&gt;c&lt;/b&gt;"), "the title is never markup");
}

#[test]
fn the_picture_goes_along_only_where_the_icon_theme_lacks_it() {
    let dir = tempfile::tempdir().unwrap();
    let apps = dir.path().join("icons/hicolor/scalable/apps");
    let has = || {
        let home = dir.path().as_os_str().to_owned();
        icon_installed(&move |k| (k == "XDG_DATA_HOME").then(|| home.clone()))
    };
    if has() {
        eprintln!("skipped: this computer has Mini installed for everyone");
        return;
    }
    std::fs::create_dir_all(&apps).unwrap();
    std::fs::write(apps.join("mini.svg"), "<svg/>").unwrap();
    assert!(has());
    assert_eq!(image_data().value_signature().to_string(), "(iiibiiay)");
}

#[test]
fn a_bus_without_a_notification_service_is_unavailable_not_a_crash() {
    let Some((_bus, addr)) = private_bus() else {
        eprintln!("skipped: dbus-daemon is not installed");
        return;
    };
    let err = LinuxBackend::connect(conn(&addr), Arc::new(|_| {})).err().expect("nothing answers");
    assert!(err.contains("No notification service"), "{err}");
}

#[test]
fn a_service_that_starts_after_mini_is_waited_for() {
    let Some((_bus, addr)) = private_bus() else {
        eprintln!("skipped: dbus-daemon is not installed");
        return;
    };
    let ours = conn(&addr);
    let (tx, rx) = std::sync::mpsc::channel();
    let waiting = ours.clone();
    std::thread::spawn(move || tx.send(LinuxBackend::wait_for_service(&waiting)));
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "nothing is there yet");
    let _server = zbus::blocking::connection::Builder::address(addr.as_str()).unwrap().name(DEST).unwrap().serve_at(PATH, Mock { calls: Default::default(), next: 0, inhibited: false }).unwrap().build().unwrap();
    assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(true));
    assert!(LinuxBackend::connect(ours, Arc::new(|_| {})).is_ok());
}
