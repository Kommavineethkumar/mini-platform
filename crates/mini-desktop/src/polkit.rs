//! Linux: the desktop's own password prompt (polkit), the desktop's side of `mini_host::biometric`.
//!
//! Mini asks polkit to confirm the person behind the action [`ACTION`]. The desktop's agent (GNOME Shell, KDE, ...) shows the
//! prompt and checks the account password, or a fingerprint where the system is set up for one. Mini never sees either, only
//! the answer, and the action gives no rights to anything.
//!
//! polkit knows the action only from a file in `/usr/share/polkit-1/actions`, which the .deb installs. A tarball or AppImage
//! cannot put it there, so [`Gate::available`] is false and the setting stays hidden. polkit also takes no text from an
//! ordinary program, so the prompt says one fixed sentence and not what Mini is about to do; Mini's own screen says that.
//!
//! Calls block, so they run on the host's blocking thread, never on the GTK loop.

use mini_host::biometric::{Gate, Outcome};
use std::collections::HashMap;
use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;
use zbus::blocking::{connection::Builder, Connection};
use zbus::zvariant::Value;

/// The action in `packaging/linux/dev.mini.Mini.policy`.
const ACTION: &str = "dev.mini.Mini.confirm-owner";
/// Long enough to type a password; then the prompt is dismissed.
const WAIT: Duration = Duration::from_secs(120);
/// `CheckAuthorizationFlags`: show the prompt.
const ALLOW_INTERACTION: u32 = 1;

#[derive(Default)]
pub struct PolkitGate {
    /// The system bus, or another address in tests.
    bus: Option<String>,
}

type Actions = Vec<(String, String, String, String, String, String, u32, u32, u32, HashMap<String, String>)>;

/// polkit's answer: `(is_authorized, is_challenge, details)`.
fn classify((authorized, challenge, details): (bool, bool, HashMap<String, String>)) -> Outcome {
    if authorized {
        Outcome::Approved
    } else if challenge {
        // It would have to ask, and nothing on this desktop can show the prompt.
        Outcome::Unavailable
    } else if details.contains_key("polkit.dismissed") {
        Outcome::Cancelled
    } else {
        Outcome::Failed("not recognized".into())
    }
}

impl PolkitGate {
    fn connect(&self) -> zbus::Result<Connection> {
        match &self.bus {
            Some(address) => Builder::address(address.as_str())?.build(),
            None => Builder::system()?.build(),
        }
    }

    fn call<B: serde::Serialize + zbus::zvariant::DynamicType>(bus: &Connection, method: &str, body: &B) -> zbus::Result<zbus::Message> {
        bus.call_method(Some("org.freedesktop.PolicyKit1"), "/org/freedesktop/PolicyKit1/Authority", Some("org.freedesktop.PolicyKit1.Authority"), method, body)
    }

    fn knows_action(&self) -> zbus::Result<bool> {
        let actions: Actions = Self::call(&self.connect()?, "EnumerateActions", &"")?.body().deserialize()?;
        Ok(actions.iter().any(|a| a.0 == ACTION))
    }

    fn ask(&self, wait: Duration) -> zbus::Result<Outcome> {
        let bus = self.connect()?;
        // Mini's own connection stands for Mini: polkit finds its process and session itself, so nothing here can name another.
        let me = bus.unique_name().map(|n| n.to_string()).unwrap_or_default();
        let id = format!("mini-{me}");
        let (tx, rx) = std::sync::mpsc::channel();
        let (asking, cancel_id) = (bus.clone(), id.clone());
        std::thread::Builder::new()
            .name("mini-polkit".into())
            .spawn(move || {
                let subject = ("system-bus-name", HashMap::from([("name", Value::from(me.as_str()))]));
                let answer = Self::call(&asking, "CheckAuthorization", &(subject, ACTION, HashMap::<&str, &str>::new(), ALLOW_INTERACTION, id.as_str()))
                    .and_then(|m| Ok(m.body().deserialize::<(bool, bool, HashMap<String, String>)>()?));
                let _ = tx.send(answer);
            })
            .map_err(|e| zbus::Error::Failure(e.to_string()))?;
        match rx.recv_timeout(wait) {
            Ok(answer) => answer.map(classify),
            Err(e) => {
                let _ = Self::call(&bus, "CancelCheckAuthorization", &cancel_id.as_str());
                Ok(Outcome::Failed(if e == RecvTimeoutError::Timeout { "it took too long" } else { "no answer" }.into()))
            }
        }
    }
}

impl Gate for PolkitGate {
    fn available(&self) -> bool {
        self.knows_action().unwrap_or(false)
    }

    fn authenticate(&self, _reason: &str) -> Outcome {
        if !self.available() {
            return Outcome::Unavailable;
        }
        // polkit is there and knows the action, so a broken call is not "cannot ask here": passing it would skip the question.
        self.ask(WAIT).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "polkit could not ask");
            Outcome::Failed("the system could not show its prompt".into())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::sync::{Arc, Mutex};

    /// A private bus, so no test reaches the computer's own polkit. `None` where `dbus-daemon` is not installed.
    struct Bus(std::process::Child, String);
    impl Bus {
        fn start() -> Option<Self> {
            let mut child = std::process::Command::new("dbus-daemon")
                .args(["--session", "--nofork", "--print-address=1"])
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .ok()?;
            let mut address = String::new();
            BufReader::new(child.stdout.take()?).read_line(&mut address).ok()?;
            Some(Self(child, address.trim().to_string()))
        }
    }
    impl Drop for Bus {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[derive(Default)]
    struct Seen {
        asked: Vec<(String, String, u32)>,
        cancelled: Vec<String>,
    }
    struct FakePolkit {
        actions: Vec<&'static str>,
        /// `None`: the prompt stays open.
        answer: Option<(bool, bool, bool)>,
        seen: Arc<Mutex<Seen>>,
    }
    #[zbus::interface(name = "org.freedesktop.PolicyKit1.Authority")]
    impl FakePolkit {
        fn enumerate_actions(&self, _locale: String) -> Actions {
            let s = String::new;
            self.actions.iter().map(|a| (a.to_string(), s(), s(), s(), s(), s(), 3, 3, 3, HashMap::new())).collect()
        }
        async fn check_authorization(
            &self,
            #[zbus(header)] header: zbus::message::Header<'_>,
            subject: (String, HashMap<String, zbus::zvariant::OwnedValue>),
            action: String,
            _details: HashMap<String, String>,
            flags: u32,
            _cancellation: String,
        ) -> (bool, bool, HashMap<String, String>) {
            let named = subject.1.get("name").and_then(|v| v.downcast_ref::<String>().ok()).unwrap_or_default();
            assert_eq!((subject.0.as_str(), named.as_str()), ("system-bus-name", header.sender().unwrap().as_str()), "Mini asks about itself only");
            self.seen.lock().unwrap().asked.push((action, named, flags));
            let Some((authorized, challenge, dismissed)) = self.answer else { std::future::pending().await };
            (authorized, challenge, if dismissed { HashMap::from([("polkit.dismissed".into(), "true".into())]) } else { HashMap::new() })
        }
        fn cancel_check_authorization(&self, id: String) {
            self.seen.lock().unwrap().cancelled.push(id);
        }
    }

    struct Rig {
        gate: PolkitGate,
        seen: Arc<Mutex<Seen>>,
        _polkit: Connection,
        _bus: Bus,
    }
    fn rig(actions: Vec<&'static str>, answer: Option<(bool, bool, bool)>) -> Option<Rig> {
        let bus = Bus::start()?;
        let seen = Arc::new(Mutex::new(Seen::default()));
        let polkit = Builder::address(bus.1.as_str())
            .unwrap()
            .name("org.freedesktop.PolicyKit1")
            .unwrap()
            .serve_at("/org/freedesktop/PolicyKit1/Authority", FakePolkit { actions, answer, seen: seen.clone() })
            .unwrap()
            .build()
            .unwrap();
        Some(Rig { gate: PolkitGate { bus: Some(bus.1.clone()) }, seen, _polkit: polkit, _bus: bus })
    }

    #[test]
    fn each_answer_means_what_polkit_says() {
        for (answer, want) in [
            ((true, false, false), Outcome::Approved),
            ((false, false, true), Outcome::Cancelled),
            ((false, false, false), Outcome::Failed("not recognized".into())),
            ((false, true, false), Outcome::Unavailable),
        ] {
            let Some(r) = rig(vec!["org.example.other", ACTION], Some(answer)) else { return };
            assert!(r.gate.available());
            assert_eq!(r.gate.authenticate("x"), want, "{answer:?}");
            let seen = r.seen.lock().unwrap();
            assert_eq!((seen.asked[0].0.as_str(), seen.asked[0].2), (ACTION, ALLOW_INTERACTION));
        }
    }

    #[test]
    fn without_the_installed_action_it_is_not_offered_and_never_asks() {
        let Some(r) = rig(vec!["org.example.other"], Some((true, false, false))) else { return };
        assert!(!r.gate.available());
        assert_eq!(r.gate.authenticate("x"), Outcome::Unavailable);
        assert!(r.seen.lock().unwrap().asked.is_empty());
    }

    #[test]
    fn a_prompt_nobody_answers_is_taken_down_and_is_not_a_yes() {
        let Some(r) = rig(vec![ACTION], None) else { return };
        assert_eq!(r.gate.ask(Duration::from_millis(300)).unwrap(), Outcome::Failed("it took too long".into()));
        let seen = r.seen.lock().unwrap();
        assert_eq!(seen.cancelled, [format!("mini-{}", seen.asked[0].1)]);
    }

    #[test]
    fn a_computer_without_polkit_does_not_offer_it() {
        assert!(!PolkitGate { bus: Some("unix:path=/nonexistent/mini".into()) }.available());
    }

    /// Against the computer's own polkit, with the action installed: shows the prompt and prints what came back.
    /// `cargo test -p mini-desktop --lib polkit::tests::real -- --ignored --nocapture`
    #[test]
    #[ignore = "shows a password prompt"]
    fn real_prompt() {
        let gate = PolkitGate::default();
        println!("offered: {}", gate.available());
        println!("answer: {:?}", gate.authenticate("x"));
    }

    #[test]
    fn the_packaged_policy_has_the_action_and_always_asks() {
        let policy = include_str!("../../../packaging/linux/dev.mini.Mini.policy");
        assert!(policy.contains(&format!("<action id=\"{ACTION}\">")));
        assert_eq!(policy.matches(">auth_self</").count(), 3, "a yes is never remembered and never given without asking");
    }
}
