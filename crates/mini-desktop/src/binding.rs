//! Where a window's shell comes from: the running host ("local") or a remote environment's loopback endpoint.

use std::fmt;
use std::sync::Arc;

use mini_host::environments::{BindError, Manager, Opened};
use serde_json::{json, Value};

use crate::ipc::{new_nonce, WindowRequest};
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

    /// The init script of a shell on this binding: the binding's own token and origin (for a remote environment, its
    /// endpoint's window token and URL; the local shell token never reaches such a window).
    pub fn init_script(&self, window: &crate::scripts::WindowInit<'_>, platform: &str, dev: bool, ipc_nonce: &str, vibrant: bool) -> String {
        crate::scripts::shell_init_script_for(window, &self.token, &self.url, platform, dev, ipc_nonce, vibrant, &self.init())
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

/// Numbers a window's environment requests. Every explicit switch (to local too) and every launch restore takes the
/// next number, and the outcome of an open applies only while its number is still the window's latest: a newer
/// request supersedes every older one, whichever finishes first. This is also how the person's choice wins over a
/// launch restore still in flight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Generation(u64);

impl Generation {
    /// Take the next number for a new request, which supersedes the ones before it.
    pub fn advance(&mut self) -> Generation {
        self.0 += 1;
        *self
    }
}

/// An open in flight: why it was started, and the window's generation it was started under.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub why: OpenFor,
    pub generation: Generation,
}

/// What to do with the outcome of an open.
#[derive(Debug, PartialEq, Eq)]
pub enum Settle {
    /// It is still the window's latest request: apply it.
    Apply,
    /// The window closed, or a newer request took over: change nothing (no rebuild, nothing remembered) and
    /// answer nobody.
    Drop,
}

/// Whether the outcome of `ticket` applies to its window, `latest` being the window's generation now (`None`: the
/// window closed).
pub fn settle(latest: Option<Generation>, ticket: Ticket) -> Settle {
    match latest {
        Some(latest) if latest == ticket.generation => Settle::Apply,
        // A closed window has nobody to answer, and a restore asked nobody. A superseded switch gets no reply
        // either: replies carry no request id, so the page cannot tell which request one belongs to, and a late
        // `failed` would be taken for the newer request's answer (or land in the newer request's fresh shell). The
        // newer request's reply is the one the page acts on; resolving the older pending call when that reply
        // arrives is the shell's side (Task 12).
        _ => Settle::Drop,
    }
}

/// One step of rebuilding a window's shell for another environment, in the order they run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RebindStep {
    /// Answer the switch in the OLD shell (the page that asked), while it is still the window's shell.
    Reply(SwitchReply),
    /// Close the window's pages: they belong to the shell being left.
    ClosePages,
    /// Install the new shell and drop the old one (on Linux its overlay goes too).
    ReplaceShell,
}

/// What rebuilding a shell does once the new shell's build is known: `built` whether it succeeded, `asked`
/// whether a shell asked (an explicit switch) rather than a launch restore. Every reply comes before
/// [`RebindStep::ReplaceShell`], so none is ever evaluated in the newly built webview (which is still loading).
/// A failed build changes nothing: the old shell keeps its pages, binding, nonce and origin.
pub fn rebind_steps(built: bool, asked: bool) -> Vec<RebindStep> {
    let mut steps = Vec::with_capacity(3);
    if asked {
        steps.push(RebindStep::Reply(if built { SwitchReply::Ok } else { SwitchReply::Failed }));
    }
    if built {
        steps.extend([RebindStep::ClosePages, RebindStep::ReplaceShell]);
    }
    steps
}

/// Whether a launch restore that succeeded switches its window, `pages` being the page views the window has now.
/// Switching rebuilds the shell, which closes its pages, so a window that already shows pages stays on local for
/// this run (and keeps the remembered environment for the next launch). An app that reopens pages by itself at
/// launch (the Browser's tabs) counts too: such a window comes back on local when the open is slower than the app.
pub fn restore_may_switch(pages: usize) -> bool {
    pages == 0
}

/// Where the outcome of an open goes: the window id, its ticket, and the result. It posts to the event loop.
pub type OpenedSink = Arc<dyn Fn(String, Ticket, Result<Opened, BindError>) + Send + Sync>;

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
    pub fn start_open(&self, win: &str, id: EnvironmentId, ticket: Ticket) -> bool {
        let Some(manager) = self.manager.clone() else { return false };
        let (opened, win) = (self.opened.clone(), win.to_owned());
        self.runtime.spawn(async move {
            let result = manager.open(id.as_str()).await;
            opened(win, ticket, result);
        });
        true
    }
}

/// The environment a window remembers on disk, kept apart from the one it shows ([`Binding::env`]). A window whose
/// launch restore has not finished, or failed for a reason that may pass (the server is offline, a port is taken),
/// shows local but still remembers its environment, so saving its state does not forget it and the next launch tries
/// again. Only a choice of the person (a switch that took effect) or an environment that no longer exists changes it.
/// Whether a restore is still in flight, or was overtaken by a switch, is the window's [`Generation`]'s business.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Remembered {
    stored: Option<EnvironmentId>,
}

impl Remembered {
    /// A window that remembers `stored`: what it shows from the start (a new pop-out inheriting its opener's), or
    /// what a window built at launch on local is to restore.
    pub fn new(stored: Option<EnvironmentId>) -> Remembered {
        Remembered { stored }
    }

    /// What is written for the window (`window.json`, `windows-open.json`).
    pub fn saved(&self) -> Option<EnvironmentId> {
        self.stored
    }

    /// The window now shows `env` (a switch, or a restore, took effect). True when what is remembered changed.
    pub fn now_showing(&mut self, env: Option<EnvironmentId>) -> bool {
        std::mem::replace(&mut self.stored, env) != env
    }

    /// The launch restore failed. An unknown environment is forgotten (the window is remembered as local); any other
    /// failure (the server is offline, a port is taken) keeps the stored id for the next launch. True when what is
    /// remembered changed.
    pub fn restore_failed(&mut self, failure: &BindError) -> bool {
        matches!(failure, BindError::Unknown(_)) && self.now_showing(None)
    }
}

/// The answer to an `environment.switch` (`window.__MINI_SHELL__.environmentResult`). These are the only replies a
/// shell gets; the detail of a failure goes to the log, never to the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SwitchReply {
    Ok,
    PortInUse(u16),
    /// No such environment: an unknown id, an id of the wrong shape, or a remote id asked of a Mini that cannot
    /// open environments.
    Unknown,
    /// Anything else, including a shell that could not be rebuilt.
    Failed,
}

impl SwitchReply {
    pub fn of_bind_error(e: &BindError) -> SwitchReply {
        match e {
            BindError::PortInUse(port) => SwitchReply::PortInUse(*port),
            BindError::Unknown(_) => SwitchReply::Unknown,
            BindError::Io(_) => SwitchReply::Failed,
        }
    }

    pub fn to_json(self) -> Value {
        let failed = |code: &str, message: &str| json!({ "ok": false, "code": code, "message": message });
        match self {
            SwitchReply::Ok => json!({ "ok": true }),
            SwitchReply::PortInUse(port) => failed("port_in_use", &format!("Port {port} is in use by another program.")),
            SwitchReply::Unknown => failed("unknown", "That environment no longer exists."),
            SwitchReply::Failed => failed("failed", "Couldn't open that environment."),
        }
    }
}

/// What a click on a remote notice needs next.
pub enum NoticeClick {
    /// Handled (or nothing to do).
    Done,
    /// No window is on the environment: open it with this manager, then come back to `Native::notice_opened`.
    Open(Arc<Manager>),
}

/// The pop-out a remote notice's `open` (its server's `view.open` payload) asks for, titled with the environment's
/// name. `None` when it names no view: a pop-out shows one view, and which view an app opens by default is the
/// shell's to know, not the desktop's.
pub fn notice_request(open: &Value, env_name: &str) -> Option<WindowRequest> {
    let text = |key: &str| open.get(key).and_then(Value::as_str).filter(|s| !s.is_empty());
    Some(WindowRequest {
        app_id: text("appId")?.to_owned(),
        view_id: text("viewId")?.to_owned(),
        params: open.get("params").filter(|p| !p.is_null()).cloned(),
        title: env_name.to_owned(),
        nonce: new_nonce(),
        new_instance: false,
        instance: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_notice_opens_its_view_and_nothing_without_one() {
        let req = notice_request(&json!({"appId": "dev.mini.agent", "viewId": "runs", "params": {"run": 9}}), "Studio").unwrap();
        assert_eq!(
            (req.app_id.as_str(), req.view_id.as_str(), req.params, req.title.as_str(), req.new_instance),
            ("dev.mini.agent", "runs", Some(json!({"run": 9})), "Studio", false)
        );
        assert_eq!(notice_request(&json!({"appId": "core", "viewId": "requests"}), "S").unwrap().params, None);
        assert!(notice_request(&json!({"appId": "dev.mini.agent"}), "S").is_none(), "no view: nothing to pop out");
        assert!(notice_request(&json!({"appId": "", "viewId": "runs"}), "S").is_none());
        assert!(notice_request(&Value::Null, "S").is_none());
    }

    #[test]
    fn every_switch_reply_has_its_exact_code_and_message() {
        assert_eq!(SwitchReply::Ok.to_json(), json!({ "ok": true }));
        assert_eq!(
            SwitchReply::PortInUse(53111).to_json(),
            json!({ "ok": false, "code": "port_in_use", "message": "Port 53111 is in use by another program." })
        );
        assert_eq!(SwitchReply::Unknown.to_json(), json!({ "ok": false, "code": "unknown", "message": "That environment no longer exists." }));
        assert_eq!(SwitchReply::Failed.to_json(), json!({ "ok": false, "code": "failed", "message": "Couldn't open that environment." }));
        assert_eq!(SwitchReply::of_bind_error(&BindError::PortInUse(53111)), SwitchReply::PortInUse(53111));
        assert_eq!(SwitchReply::of_bind_error(&BindError::Unknown("env_0123456789ab".into())), SwitchReply::Unknown);
        // The internal error never reaches the page.
        let io = SwitchReply::of_bind_error(&BindError::Io(std::io::Error::other("secret detail at /Users/x")));
        assert_eq!(io, SwitchReply::Failed);
        assert!(!io.to_json().to_string().contains("secret"));
    }

    fn env(id: &str) -> EnvironmentId {
        EnvironmentId::remote(id).unwrap()
    }

    #[test]
    fn a_failed_restore_keeps_the_stored_environment_unless_it_is_gone() {
        let studio = env("env_0123456789ab");
        // Offline server or taken port: the window shows local, but saving it still writes the remote id.
        for failure in [BindError::PortInUse(53111), BindError::Io(std::io::Error::other("offline"))] {
            let mut r = Remembered::new(Some(studio));
            assert!(!r.restore_failed(&failure));
            assert_eq!(r.saved(), Some(studio), "{failure}");
        }
        // The environment was removed: the stored value is corrected to local.
        let mut r = Remembered::new(Some(studio));
        assert!(r.restore_failed(&BindError::Unknown("env_0123456789ab".into())));
        assert_eq!(r.saved(), None);
        // A switch changes it; showing what is already remembered does not.
        assert!(r.now_showing(Some(studio)));
        assert!(!r.now_showing(Some(studio)));
        assert!(r.now_showing(None));
    }

    fn ticket(why: OpenFor, generation: Generation) -> Ticket {
        Ticket { why, generation }
    }

    #[test]
    fn only_the_latest_request_of_a_window_applies() {
        let studio = env("env_0123456789ab");
        // X, then local: local takes effect at once, and X arriving later changes nothing and is not answered.
        let mut g = Generation::default();
        let x = g.advance();
        let _local = g.advance();
        assert_eq!(settle(Some(g), ticket(OpenFor::Switch, x)), Settle::Drop);
        // A, then B, A arriving last: B applies, A is dropped (and not answered), in either order of arrival.
        let mut g = Generation::default();
        let (a, b) = (g.advance(), g.advance());
        assert_eq!(settle(Some(g), ticket(OpenFor::Switch, b)), Settle::Apply);
        assert_eq!(settle(Some(g), ticket(OpenFor::Switch, a)), Settle::Drop);
        // A launch restore, then an explicit switch: the person's choice wins and the restore answers nobody.
        let mut g = Generation::default();
        let restore = g.advance();
        assert_eq!(settle(Some(g), ticket(OpenFor::Restore(studio), restore)), Settle::Apply);
        let switch = g.advance();
        assert_eq!(settle(Some(g), ticket(OpenFor::Restore(studio), restore)), Settle::Drop);
        assert_eq!(settle(Some(g), ticket(OpenFor::Switch, switch)), Settle::Apply);
        // A window that closed in the meantime: nothing to apply and nobody to answer.
        assert_eq!(settle(None, ticket(OpenFor::Switch, switch)), Settle::Drop);
        assert_eq!(settle(None, ticket(OpenFor::Restore(studio), restore)), Settle::Drop);
    }

    #[test]
    fn a_restore_does_not_switch_a_window_that_shows_pages() {
        assert!(restore_may_switch(0));
        assert!(!restore_may_switch(1));
        assert!(!restore_may_switch(12));
    }

    /// How many replies the shell gets for one outcome: an applied switch is answered once, a dropped one never.
    fn replies(s: &Settle) -> usize {
        match s {
            Settle::Apply => 1,
            Settle::Drop => 0,
        }
    }

    #[test]
    fn a_then_b_gets_exactly_one_reply_whichever_finishes_first() {
        // `settle` only looks at the window's generation now, so the order the two outcomes arrive in cannot
        // change their fate: B applies (one reply), A is dropped (none).
        let mut g = Generation::default();
        let (a, b) = (g.advance(), g.advance());
        let a_first = replies(&settle(Some(g), ticket(OpenFor::Switch, a))) + replies(&settle(Some(g), ticket(OpenFor::Switch, b)));
        let b_first = replies(&settle(Some(g), ticket(OpenFor::Switch, b))) + replies(&settle(Some(g), ticket(OpenFor::Switch, a)));
        assert_eq!((a_first, b_first), (1, 1));
        // X, then local (answered at once, no open): X's late outcome adds no reply.
        let mut g = Generation::default();
        let x = g.advance();
        let _local = g.advance();
        assert_eq!(replies(&settle(Some(g), ticket(OpenFor::Switch, x))), 0);
    }

    #[test]
    fn the_reply_goes_to_the_old_shell_before_it_is_replaced() {
        // An explicit switch: answered in the shell that asked, before its pages close and it is replaced.
        assert_eq!(rebind_steps(true, true), [RebindStep::Reply(SwitchReply::Ok), RebindStep::ClosePages, RebindStep::ReplaceShell]);
        // The build failed: only the old shell hears about it; nothing closes or changes.
        assert_eq!(rebind_steps(false, true), [RebindStep::Reply(SwitchReply::Failed)]);
        // A launch restore asked nobody, so nothing is answered either way.
        assert_eq!(rebind_steps(true, false), [RebindStep::ClosePages, RebindStep::ReplaceShell]);
        assert!(rebind_steps(false, false).is_empty());
        // Nothing is ever said after the shell is replaced, i.e. in the new webview.
        for (built, asked) in [(true, true), (true, false), (false, true), (false, false)] {
            let steps = rebind_steps(built, asked);
            let replaced = steps.iter().position(|s| *s == RebindStep::ReplaceShell).unwrap_or(steps.len());
            assert!(steps[replaced..].iter().all(|s| !matches!(s, RebindStep::Reply(_))));
        }
    }

    #[test]
    fn a_remote_window_gets_the_endpoint_url_and_window_token_and_never_the_local_ones() {
        let local = Binding::local("http://127.0.0.1:7410", "msh_local_secret");
        let studio = mini_host::environments::Environment {
            id: "env_0123456789ab".into(),
            name: "Studio".into(),
            address: "https://studio.example".into(),
            scope: Default::default(),
            port: 53111,
            last_connected_at: None,
        };
        let remote = Binding::remote(Opened { url: "http://127.0.0.1:53111".into(), window_token: "wtok_remote".into(), env: studio }).unwrap();
        let window = crate::scripts::WindowInit { window_id: "main", pop: false, runtime_id: "rt_1" };
        let s = remote.init_script(&window, "linux", false, "n", false);
        assert!(s.contains("token: \"wtok_remote\""), "{s}");
        assert!(s.contains("hostUrl: \"http://127.0.0.1:53111\""), "{s}");
        assert!(!s.contains("msh_local_secret") && !s.contains("127.0.0.1:7410"), "{s}");
        // The same code gives a local window the local ones.
        let l = local.init_script(&window, "linux", false, "n", false);
        assert!(l.contains("token: \"msh_local_secret\"") && l.contains("hostUrl: \"http://127.0.0.1:7410\""), "{l}");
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
