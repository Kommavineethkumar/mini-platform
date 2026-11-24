//! Where a window's shell comes from: the running host ("local") or a remote environment's loopback endpoint.

use std::fmt;
use std::sync::Arc;

use mini_host::environments::{BindError, Manager, Opened};
use serde_json::{json, Value};

use crate::scripts::EnvInit;
use crate::window_state::EnvironmentId;

/// The shell a window loads. For local, the running host's URL and shell token; for a remote environment, its
/// endpoint's URL and window token.
#[derive(Clone)]
pub struct Binding {
    /// `None`: the running host.
    pub env: Option<EnvironmentId>,
    pub name: String,
    /// The shell's URL, which is also its origin (`host_url`).
    pub url: String,
    pub token: String,
}

/// The URL and token are a credential together, so neither is shown.
impl fmt::Debug for Binding {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Binding").field("env", &self.env).field("name", &self.name).finish_non_exhaustive()
    }
}

impl Binding {
    pub fn local(host_url: &str, token: &str) -> Binding {
        Binding { env: None, name: mini_host::environments::local_name().to_owned(), url: host_url.to_owned(), token: token.to_owned() }
    }

    /// `None` if the manager handed back an id that is not one (it never should).
    pub fn remote(opened: Opened) -> Option<Binding> {
        let env = EnvironmentId::remote(&opened.env.id)?;
        Some(Binding { env: Some(env), name: opened.env.name, url: opened.url, token: opened.window_token })
    }

    pub fn is_local(&self) -> bool {
        self.env.is_none()
    }

    /// What the shell's init script says about it (`window.__MINI__.environment`).
    pub fn init(&self) -> EnvInit<'_> {
        match &self.env {
            None => EnvInit { id: crate::ipc::LOCAL_ENVIRONMENT, name: &self.name, kind: "local" },
            Some(id) => EnvInit { id: id.as_str(), name: &self.name, kind: "remote" },
        }
    }

    /// The title of a main window on this binding: unchanged (`local_title`) for local.
    pub fn main_title(&self, local_title: &str) -> String {
        if self.is_local() { local_title.to_owned() } else { format!("{}: Mini", self.name) }
    }
}

/// Why an environment is being opened for a window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenFor {
    /// The window's shell asked (`environment.switch`): it is answered through `environmentResult`.
    Switch,
    /// The window came back at launch remembering this environment: nobody is answered.
    Restore(EnvironmentId),
}

/// Where the outcome of an open goes: the window id, why it was opened, and the result. It posts to the event loop.
pub type OpenedSink = Arc<dyn Fn(String, OpenFor, Result<Opened, BindError>) + Send + Sync>;

/// The desktop's view of the environments it can bind windows to.
#[derive(Clone)]
pub struct Environments {
    /// `None` unless the host runs as a desktop.
    pub manager: Option<Arc<Manager>>,
    pub runtime: tokio::runtime::Handle,
    pub local: Binding,
    pub opened: OpenedSink,
}

impl Environments {
    /// Open environment `id` for window `win` on the runtime, never on the calling (main) thread; the outcome goes
    /// to [`Environments::opened`]. False (nothing started) when this Mini cannot open environments.
    pub fn start_open(&self, win: &str, id: EnvironmentId, why: OpenFor) -> bool {
        let Some(manager) = self.manager.clone() else { return false };
        let (opened, win) = (self.opened.clone(), win.to_owned());
        self.runtime.spawn(async move {
            let result = manager.open(id.as_str()).await;
            opened(win, why, result);
        });
        true
    }
}

/// The environment a window remembers on disk, kept apart from the one it shows ([`Binding::env`]). A window whose
/// launch restore has not finished, or failed for a reason that may pass (the server is offline, a port is taken),
/// shows local but still remembers its environment, so saving its state does not forget it and the next launch tries
/// again. Only a choice of the person (a switch that took effect) or an environment that no longer exists changes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Remembered {
    stored: Option<EnvironmentId>,
    /// The launch restore still in flight, if any.
    restoring: Option<EnvironmentId>,
}

impl Remembered {
    /// A window built at launch from what was stored: a remote id is to be restored.
    pub fn launch(stored: Option<EnvironmentId>) -> Remembered {
        Remembered { stored, restoring: stored }
    }

    /// A window that shows (and so remembers) `env` from the start, e.g. a new pop-out inheriting its opener's.
    pub fn showing(env: Option<EnvironmentId>) -> Remembered {
        Remembered { stored: env, restoring: None }
    }

    /// What is written for the window (`window.json`, `windows-open.json`).
    pub fn saved(&self) -> Option<EnvironmentId> {
        self.stored
    }

    pub fn restoring(&self) -> Option<EnvironmentId> {
        self.restoring
    }

    /// The person asked for another environment: a restore still in flight must not override that choice.
    pub fn cancel_restore(&mut self) {
        self.restoring = None;
    }

    /// The window now shows `env` (a switch, or a restore, took effect).
    pub fn now_showing(&mut self, env: Option<EnvironmentId>) {
        *self = Remembered::showing(env);
    }

    /// The launch restore of `id` ended. True when it still applies (the window should show the environment on
    /// success); false when it was cancelled or superseded. An unknown environment is forgotten (the window is
    /// remembered as local); any other failure keeps the stored id for the next launch.
    pub fn restore_ended(&mut self, id: EnvironmentId, failure: Option<&BindError>) -> bool {
        if self.restoring != Some(id) {
            return false;
        }
        self.restoring = None;
        if matches!(failure, Some(BindError::Unknown(_))) {
            self.stored = None;
        }
        true
    }
}

/// The answer to an `environment.switch` (`window.__MINI_SHELL__.environmentResult`).
pub fn switch_ok() -> Value {
    json!({ "ok": true })
}

pub fn switch_failed(code: &str, message: &str) -> Value {
    json!({ "ok": false, "code": code, "message": message })
}

/// Why a switch did not happen, in the shell's words.
pub fn bind_failure(e: &BindError) -> Value {
    match e {
        BindError::PortInUse(port) => switch_failed("port_in_use", &format!("Port {port} is in use by another program.")),
        BindError::Unknown(_) => switch_failed("unknown_environment", "That environment no longer exists."),
        BindError::Io(e) => switch_failed("unavailable", &format!("Mini could not open that environment: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn port_in_use_is_reported_with_the_port() {
        assert_eq!(
            bind_failure(&BindError::PortInUse(53111)),
            json!({ "ok": false, "code": "port_in_use", "message": "Port 53111 is in use by another program." })
        );
    }

    fn env(id: &str) -> EnvironmentId {
        EnvironmentId::remote(id).unwrap()
    }

    #[test]
    fn a_failed_restore_keeps_the_stored_environment_unless_it_is_gone() {
        let studio = env("env_0123456789ab");
        // Offline server or taken port: the window shows local, but saving it still writes the remote id.
        for failure in [BindError::PortInUse(53111), BindError::Io(std::io::Error::other("offline"))] {
            let mut r = Remembered::launch(Some(studio));
            assert_eq!(r.restoring(), Some(studio));
            assert!(r.restore_ended(studio, Some(&failure)));
            assert_eq!((r.saved(), r.restoring()), (Some(studio), None), "{failure}");
        }
        // The environment was removed: the stored value is corrected to local.
        let mut r = Remembered::launch(Some(studio));
        assert!(r.restore_ended(studio, Some(&BindError::Unknown("env_0123456789ab".into()))));
        assert_eq!(r.saved(), None);
        // Success keeps it, and the window then shows it.
        let mut r = Remembered::launch(Some(studio));
        assert!(r.restore_ended(studio, None));
        assert_eq!(r.saved(), Some(studio));
    }

    #[test]
    fn a_switch_wins_over_a_restore_still_in_flight() {
        let (studio, other) = (env("env_0123456789ab"), env("env_ba9876543210"));
        let mut r = Remembered::launch(Some(studio));
        r.cancel_restore();
        r.now_showing(Some(other));
        // The late restore outcome no longer applies, whatever it is, and the choice stays.
        assert!(!r.restore_ended(studio, None));
        assert!(!r.restore_ended(studio, Some(&BindError::Unknown("env_0123456789ab".into()))));
        assert_eq!((r.saved(), r.restoring()), (Some(other), None));
        // Local at launch: nothing to restore, and a stale outcome is ignored.
        let mut l = Remembered::launch(None);
        assert_eq!(l.restoring(), None);
        assert!(!l.restore_ended(studio, None));
        assert_eq!(Remembered::showing(Some(studio)).restoring(), None);
    }

    #[test]
    fn a_binding_never_shows_its_url_or_token() {
        let b = Binding { env: EnvironmentId::remote("env_0123456789ab"), name: "Studio".into(), url: "http://127.0.0.1:53111".into(), token: "wtok_secret".into() };
        let shown = format!("{b:?}");
        assert!(!shown.contains("wtok_secret") && !shown.contains("53111"), "{shown}");
        assert_eq!(b.main_title("Mini"), "Studio: Mini");
        assert_eq!(b.init().kind, "remote");
        let l = Binding::local("http://127.0.0.1:7410", "t");
        assert_eq!(l.main_title("Mini"), "Mini");
        assert_eq!(l.init().id, crate::ipc::LOCAL_ENVIRONMENT);
    }
}
