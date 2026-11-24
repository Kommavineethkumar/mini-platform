//! Where a window's shell comes from: the running host ("local") or a remote environment's loopback endpoint.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use mini_host::environments::{BindError, Manager, Opened};
use serde_json::{json, Value};

use crate::scripts::EnvInit;
use crate::window_state::EnvironmentId;

/// How long a launch waits for a remembered environment's endpoint before the window opens on local.
const LAUNCH_OPEN_TIMEOUT: Duration = Duration::from_secs(5);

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

/// The desktop's view of the environments it can bind windows to.
#[derive(Clone)]
pub struct Environments {
    /// `None` unless the host runs as a desktop.
    pub manager: Option<Arc<Manager>>,
    pub runtime: tokio::runtime::Handle,
    pub local: Binding,
}

impl Environments {
    /// The binding a restored window reopens: its remembered environment, or local when there is none, it is gone,
    /// or its endpoint cannot start. Blocks the calling (main) thread for at most [`LAUNCH_OPEN_TIMEOUT`]; only
    /// used while windows are being restored.
    pub fn restore(&self, env: Option<EnvironmentId>) -> Binding {
        let (Some(id), Some(manager)) = (env, self.manager.as_ref()) else { return self.local.clone() };
        let opened = self.runtime.block_on(async { tokio::time::timeout(LAUNCH_OPEN_TIMEOUT, manager.open(id.as_str())).await });
        match opened {
            Ok(Ok(opened)) => Binding::remote(opened).unwrap_or_else(|| self.local.clone()),
            Ok(Err(e)) => {
                tracing::info!(environment = %id.as_str(), "the window opens on local: {e}");
                self.local.clone()
            }
            Err(_) => {
                tracing::info!(environment = %id.as_str(), "the window opens on local: the environment did not open in time");
                self.local.clone()
            }
        }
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
