//! Native operating-system notifications (lane P3d). The host (`mini_host::delivery`) decides *whether* and *what*; this module
//! only draws what it is told to, asks the operating system for permission, reads Do Not Disturb where the OS lets it, and
//! reports clicks back.
//!
//! | OS | Mechanism | Click | Notes |
//! | --- | --- | --- | --- |
//! | macOS | `UNUserNotificationCenter` from a `.app` bundle; a bare binary falls back to `osascript` | delegate `didReceiveNotificationResponse` | permission asked the first time notifications are turned on |
//! | Windows | WinRT toasts (`ToastNotificationManager`) under the AppUserModelID `dev.mini.Mini` | `Activated` event | the installer registers the AUMID; Mini also registers it per user on first use |
//! | Linux | the freedesktop Notifications spec over D-Bus (`zbus`, already a dependency; no new crate) | `ActionInvoked` signal | a `default` action is the click; replaced in place with `replaces_id` |
//!
//! `mini serve` has no sink, so it never shows one.

use mini_contract::redaction::Level;
use mini_host::delivery::{Delivery, Notification, Outgoing, HIDDEN_BODY, HIDDEN_TITLE};
use mini_host::environments::{Manager, RemoteNotice};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(windows)]
pub mod windows;

/// Reports a click on notification `id` (ours, not the OS's).
pub type OnClick = Arc<dyn Fn(&str) + Send + Sync>;
/// Reports a permission change that arrives later (macOS answers the prompt asynchronously).
pub type OnPermission = Arc<dyn Fn(Permission) + Send + Sync>;

/// What the operating system lets Mini do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Permission {
    /// Notifications can be shown.
    Authorized,
    /// The person (or the system) said no: Mini says where to turn them back on.
    Denied,
    /// The OS has not been asked yet (macOS asks on first use).
    Unknown,
    /// No way to show notifications here (no D-Bus service, a bare binary where only a fallback works, ...).
    Unavailable(String),
}

impl Permission {
    pub fn code(&self) -> &'static str {
        match self {
            Permission::Authorized => "authorized",
            Permission::Denied => "denied",
            Permission::Unknown => "unknown",
            Permission::Unavailable(_) => "unavailable",
        }
    }
}

/// One operating system's way of drawing notifications. Calls come from blocking threads, never from the event loop.
pub trait Backend: Send + Sync + 'static {
    fn name(&self) -> &'static str;
    /// Ask for permission (first use) and return the state known right away.
    fn authorize(&self) -> Permission;
    /// The state without asking.
    fn permission(&self) -> Permission;
    /// Show, or update in place when `n.replaces`.
    fn show(&self, n: &Notification) -> Result<(), String>;
    /// Take a notification off the screen (the thing it was about is settled).
    fn close(&self, id: &str);
    /// The OS's Do Not Disturb / Focus: `None` when it cannot be read.
    fn dnd(&self) -> Option<bool>;
    /// Where the person turns notifications on if they are denied, for Settings.
    fn settings_hint(&self) -> &'static str {
        ""
    }
}

/// The platform report Settings shows (`GET /api/v1/notifications` -> `platform`).
pub fn platform_report(b: &dyn Backend, p: &Permission) -> Value {
    let mut v = json!({ "backend": b.name(), "state": p.code(), "hint": b.settings_hint() });
    if let Permission::Unavailable(why) = p {
        v["reason"] = json!(why);
    }
    v
}

/// What Settings should hear after drawing one banner. A failed show only means "unavailable" while the operating system
/// allows notifications; when the person said no, or has not been asked yet, that permission is the truth Settings needs (it
/// names where to turn them on). `failing` is whether the last report was such a failure: the next banner that does show
/// reports the permission again, so Settings does not stay on "unavailable". Returns the state to report, if any, and the
/// new `failing`. Pure.
fn after_show(shown: Result<(), String>, permission: Permission, failing: bool) -> (Option<Permission>, bool) {
    match (shown, permission) {
        (Err(e), Permission::Authorized) => (Some(Permission::Unavailable(e)), true),
        (Err(_), p) => (Some(p), false),
        (Ok(()), p) if failing => (Some(p), false),
        (Ok(()), _) => (None, false),
    }
}

/// Whether the last banner failed to show, shared by local and remote notices so a banner from either clears a failure
/// either reported.
#[derive(Clone, Default)]
pub struct ShowHealth(Arc<Mutex<bool>>);

impl ShowHealth {
    /// Draw `n` with `b` and tell Settings what changed.
    fn show(&self, d: &Delivery, b: &dyn Backend, n: &Notification, what: &str) {
        let shown = b.show(n);
        if let Err(e) = &shown {
            tracing::warn!(backend = b.name(), "{what} not shown: {e}");
        }
        let mut failing = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let (report, next) = after_show(shown, b.permission(), *failing);
        *failing = next;
        if let Some(p) = report {
            d.report_platform(platform_report(b, &p));
        }
    }

    /// A fresh permission answer was reported: it replaces any failure.
    fn clear(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = false;
    }
}

/// Wire a backend to the host: it draws what the host sends, answers `Authorize`, and its clicks and Do Not Disturb reading go back.
/// Built by `make_backend` below on the thread that owns the OS objects (macOS: the main thread).
pub fn run(delivery: Delivery, backend: Arc<dyn Backend>, health: ShowHealth, rt: &tokio::runtime::Handle) {
    let mut rx = delivery.subscribe();
    let b = backend.clone();
    delivery.set_dnd_probe(move || b.dnd());
    delivery.report_platform(platform_report(backend.as_ref(), &backend.permission()));
    let d = delivery.clone();
    rt.spawn(async move {
        loop {
            let msg = match rx.recv().await {
                Ok(m) => m,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => return,
            };
            let b = backend.clone();
            let d = d.clone();
            let health = health.clone();
            let _ = tokio::task::spawn_blocking(move || match msg {
                Outgoing::Show(n) => health.show(&d, b.as_ref(), &n, "notification"),
                Outgoing::Close(id) => b.close(&id),
                Outgoing::Authorize => {
                    let p = b.authorize();
                    tracing::info!(backend = b.name(), state = p.code(), "notification permission");
                    health.clear();
                    d.report_platform(platform_report(b.as_ref(), &p));
                }
            })
            .await;
        }
    });
}

/// Where a click on a remote notice goes: the environment's id and its server's `view.open` payload (or `null`).
pub type OnRemoteClick = Arc<dyn Fn(String, Value) + Send + Sync>;

/// Notifications from the remote environments this desktop is the client of, drawn by the same backend as local ones.
#[derive(Clone)]
pub struct Remote {
    pub manager: Arc<Manager>,
    pub on_click: OnRemoteClick,
}

/// The remote notices drawn lately, by our id, so a click finds its environment and what to open. Ids are
/// `r:<environment id>:<n>`: a local notice's id (`n1`, ...) never starts with `r:`, and another environment's never
/// has the same environment id, so a click can only reach the notice it was on.
#[derive(Default)]
pub struct RemoteIds {
    next: u64,
    shown: VecDeque<(String, String, Value)>,
}

impl RemoteIds {
    /// How many are remembered; an older banner's click does nothing (as a local one's that was forgotten).
    const MAX: usize = 200;

    /// Remember `n` and return the banner to draw for it.
    pub fn add(&mut self, n: RemoteNotice) -> Notification {
        self.next += 1;
        let id = format!("r:{}:{}", n.env_id, self.next);
        if self.shown.len() >= Self::MAX {
            self.shown.pop_front();
        }
        self.shown.push_back((id.clone(), n.env_id.clone(), n.open));
        // A notice the gate hid (Mini locked or presenting) names nothing, not even the environment it came from.
        let hidden = n.title == HIDDEN_TITLE && n.body == HIDDEN_BODY;
        Notification {
            id,
            title: if hidden { n.title } else { format!("{} \u{b7} {}", n.env_name, n.title) },
            body: n.body,
            replaces: false,
            // The server's urgency decided whether it passed Do Not Disturb here (the gate); it is not carried on.
            urgent: false,
            level: if hidden { Level::Hidden } else { Level::Full },
            count: 1,
            group: format!("env:{}", n.env_id),
        }
    }

    /// The environment and `open` of remote notice `id`; `None` for a local id or one no longer remembered.
    pub fn clicked(&self, id: &str) -> Option<(String, Value)> {
        if !id.starts_with("r:") {
            return None;
        }
        self.shown.iter().find(|(i, ..)| i == id).map(|(_, env, open)| (env.clone(), open.clone()))
    }
}

/// Draw the remote environments' notices with `backend`. The gate (this computer's on/off, Do Not Disturb, locked
/// and presenting) is the same one local notifications pass, set on the manager so it applies before a notice is
/// broadcast; what arrives here is drawn.
pub fn run_remote(delivery: Delivery, remote: Remote, ids: Arc<Mutex<RemoteIds>>, backend: Arc<dyn Backend>, health: ShowHealth, rt: &tokio::runtime::Handle) {
    let d = delivery.clone();
    remote.manager.set_gate(Arc::new(move |urgent| d.remote_level(urgent)));
    let mut rx = remote.manager.notices();
    rt.spawn(async move {
        loop {
            let notice = match rx.recv().await {
                Ok(n) => n,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => return,
            };
            let n = ids.lock().unwrap_or_else(|e| e.into_inner()).add(notice);
            let (b, d, health) = (backend.clone(), delivery.clone(), health.clone());
            let _ = tokio::task::spawn_blocking(move || health.show(&d, b.as_ref(), &n, "remote notice")).await;
        }
    });
}

/// The callbacks a backend is built with. A click on a remote notice goes only to its environment (`remote`); any
/// other goes to the host.
pub fn callbacks(delivery: &Delivery, backend_name: &'static str, ids: &Arc<Mutex<RemoteIds>>, remote: Option<&Remote>) -> (OnClick, OnPermission) {
    let d = delivery.clone();
    let (ids, on_remote) = (ids.clone(), remote.map(|r| r.on_click.clone()));
    let click: OnClick = Arc::new(move |id| {
        let remote = ids.lock().unwrap_or_else(|e| e.into_inner()).clicked(id);
        if let Some((env, open)) = remote {
            tracing::info!(backend = backend_name, id, "remote notice clicked");
            if let Some(f) = &on_remote {
                f(env, open);
            }
            return;
        }
        if id.starts_with("r:") {
            tracing::info!(backend = backend_name, id, "a remote notice no longer remembered was clicked");
            return;
        }
        let found = d.clicked(id);
        tracing::info!(backend = backend_name, id, found, "notification clicked");
    });
    let d = delivery.clone();
    let perm: OnPermission = Arc::new(move |p| {
        d.report_platform(json!({ "backend": backend_name, "state": p.code(), "hint": "" }));
    });
    (click, perm)
}

/// Draw local and remote notices with `b` from now on.
fn start_backend(delivery: Delivery, b: Arc<dyn Backend>, remote: Option<Remote>, ids: Arc<Mutex<RemoteIds>>, rt: &tokio::runtime::Handle) {
    let health = ShowHealth::default();
    if let Some(remote) = remote {
        run_remote(delivery.clone(), remote, ids, b.clone(), health.clone(), rt);
    }
    run(delivery, b, health, rt);
}

/// Start notifications for this process: pick the platform backend, connect it to the host and, on a desktop that is the
/// client of remote environments, to their notices. A failure is logged and means "no native notifications"; nothing
/// else in Mini depends on it. Call on the main thread (macOS needs it for the delegate).
pub fn start(delivery: Delivery, remote: Option<Remote>, rt: &tokio::runtime::Handle) {
    let ids = Arc::new(Mutex::new(RemoteIds::default()));
    let connect = |delivery: Delivery, b: Arc<dyn Backend>, rt: &tokio::runtime::Handle| start_backend(delivery, b, remote.clone(), ids.clone(), rt);
    #[cfg(target_os = "linux")]
    {
        let (click, _perm) = callbacks(&delivery, "freedesktop", &ids, remote.as_ref());
        match linux::LinuxBackend::connect_session(click.clone()) {
            Ok(b) => connect(delivery, Arc::new(b), rt),
            Err(e) => {
                tracing::warn!("native notifications: {e}");
                delivery.report_platform(json!({ "backend": "freedesktop", "state": "unavailable", "reason": e, "hint": "Install a notification service (most desktops have one)." }));
                // A service that starts after Mini is used from then on.
                let (remote, ids, rt) = (remote.clone(), ids.clone(), rt.clone());
                let waited = std::thread::Builder::new().name("mini-notify-wait".into()).spawn(move || {
                    let Ok(conn) = zbus::blocking::Connection::session() else { return };
                    if !linux::LinuxBackend::wait_for_service(&conn) {
                        return;
                    }
                    match linux::LinuxBackend::connect(conn, click) {
                        Ok(b) => {
                            tracing::info!("native notifications: a notification service is running now");
                            start_backend(delivery, Arc::new(b), remote, ids, &rt);
                        }
                        Err(e) => tracing::warn!("native notifications: {e}"),
                    }
                });
                if let Err(e) = waited {
                    tracing::debug!("not waiting for a notification service: {e}");
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let (click, perm) = callbacks(&delivery, "usernotifications", &ids, remote.as_ref());
        let b = macos::MacBackend::new(click, perm);
        connect(delivery, Arc::new(b), rt);
    }
    #[cfg(windows)]
    {
        let (click, _perm) = callbacks(&delivery, "toast", &ids, remote.as_ref());
        match windows::WinBackend::new(click) {
            Ok(b) => connect(delivery, Arc::new(b), rt),
            Err(e) => {
                tracing::warn!("native notifications: {e}");
                delivery.report_platform(json!({ "backend": "toast", "state": "unavailable", "reason": e, "hint": "" }));
            }
        }
    }
}

/// Mini windows showing now and whether one has the keyboard focus, for the host's "is the person looking" rule.
/// `pop_outs` counts open pop-out windows; the main window counts unless background Mini hid it.
pub fn report_windows(delivery: &Delivery, main_visible: bool, pop_outs: usize, focused: bool) {
    delivery.set_windows(usize::from(main_visible) + pop_outs, focused);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notice(env: &str) -> RemoteNotice {
        RemoteNotice { env_id: env.into(), env_name: "Studio".into(), title: "Saved".into(), body: "b".into(), open: json!({ "appId": "core", "viewId": "requests" }) }
    }

    #[test]
    fn a_remote_notice_is_namespaced_and_its_click_reaches_only_its_environment() {
        let mut ids = RemoteIds::default();
        let a = ids.add(notice("env_a"));
        let b = ids.add(notice("env_b"));
        assert!(a.id.starts_with("r:env_a:") && b.id.starts_with("r:env_b:") && a.id != b.id);
        assert_eq!((a.title.as_str(), a.group.as_str(), a.replaces), ("Studio \u{b7} Saved", "env:env_a", false));
        assert_eq!(ids.clicked(&a.id), Some(("env_a".into(), json!({ "appId": "core", "viewId": "requests" }))));
        assert_eq!(ids.clicked(&b.id).map(|(e, _)| e), Some("env_b".into()));
        assert_eq!(ids.clicked("n1"), None, "a local id is never a remote notice");
        assert_eq!(ids.clicked("r:env_a:999"), None);
    }

    #[test]
    fn a_hidden_remote_notice_does_not_name_its_environment() {
        let mut ids = RemoteIds::default();
        let n = ids.add(RemoteNotice { title: HIDDEN_TITLE.into(), body: HIDDEN_BODY.into(), ..notice("env_a") });
        assert_eq!((n.title.as_str(), n.body.as_str(), n.level), ("Mini", HIDDEN_BODY, Level::Hidden));
        assert_eq!(ids.clicked(&n.id).map(|(e, _)| e), Some("env_a".into()), "a hidden notice still opens its environment");
    }

    #[test]
    fn a_failed_show_reports_the_permission_unless_the_computer_allows_notifications() {
        let failed = || Err::<(), _>("no".to_string());
        assert_eq!(after_show(failed(), Permission::Authorized, false), (Some(Permission::Unavailable("no".into())), true));
        assert_eq!(after_show(failed(), Permission::Denied, false), (Some(Permission::Denied), false), "Settings keeps saying where to turn them on");
        assert_eq!(after_show(failed(), Permission::Unknown, true), (Some(Permission::Unknown), false));
        assert_eq!(after_show(Ok(()), Permission::Authorized, false), (None, false), "a banner that shows changes nothing");
        assert_eq!(after_show(Ok(()), Permission::Authorized, true), (Some(Permission::Authorized), false), "the next banner that shows ends 'unavailable'");
    }

    #[test]
    fn only_the_latest_remote_notices_are_remembered() {
        let mut ids = RemoteIds::default();
        let first = ids.add(notice("env_a")).id;
        for _ in 0..RemoteIds::MAX {
            ids.add(notice("env_a"));
        }
        assert_eq!(ids.clicked(&first), None);
        assert_eq!(ids.shown.len(), RemoteIds::MAX);
    }
}
