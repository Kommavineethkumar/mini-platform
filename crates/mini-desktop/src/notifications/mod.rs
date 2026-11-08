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

use mini_host::delivery::{Delivery, Notification, Outgoing};
use serde_json::{json, Value};
use std::sync::Arc;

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

/// Wire a backend to the host: it draws what the host sends, answers `Authorize`, and its clicks and Do Not Disturb reading go back.
/// Built by `make_backend` below on the thread that owns the OS objects (macOS: the main thread).
pub fn run(delivery: Delivery, backend: Arc<dyn Backend>, rt: &tokio::runtime::Handle) {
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
            let _ = tokio::task::spawn_blocking(move || match msg {
                Outgoing::Show(n) => {
                    if let Err(e) = b.show(&n) {
                        tracing::warn!(backend = b.name(), "notification not shown: {e}");
                        d.report_platform(platform_report(b.as_ref(), &Permission::Unavailable(e)));
                    }
                }
                Outgoing::Close(id) => b.close(&id),
                Outgoing::Authorize => {
                    let p = b.authorize();
                    tracing::info!(backend = b.name(), state = p.code(), "notification permission");
                    d.report_platform(platform_report(b.as_ref(), &p));
                }
            })
            .await;
        }
    });
}

/// The callbacks a backend is built with.
pub fn callbacks(delivery: &Delivery, backend_name: &'static str) -> (OnClick, OnPermission) {
    let d = delivery.clone();
    let click: OnClick = Arc::new(move |id| {
        let found = d.clicked(id);
        tracing::info!(backend = backend_name, id, found, "notification clicked");
    });
    let d = delivery.clone();
    let perm: OnPermission = Arc::new(move |p| {
        d.report_platform(json!({ "backend": backend_name, "state": p.code(), "hint": "" }));
    });
    (click, perm)
}

/// Start notifications for this process: pick the platform backend, connect it to the host. A failure is logged and means
/// "no native notifications"; nothing else in Mini depends on it. Call on the main thread (macOS needs it for the delegate).
pub fn start(delivery: Delivery, rt: &tokio::runtime::Handle) {
    #[cfg(target_os = "linux")]
    {
        let (click, _perm) = callbacks(&delivery, "freedesktop");
        match linux::LinuxBackend::connect_session(click) {
            Ok(b) => run(delivery, Arc::new(b), rt),
            Err(e) => {
                tracing::warn!("native notifications: {e}");
                delivery.report_platform(json!({ "backend": "freedesktop", "state": "unavailable", "reason": e, "hint": "Install a notification service (most desktops have one)." }));
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let (click, perm) = callbacks(&delivery, "usernotifications");
        let b = macos::MacBackend::new(click, perm);
        run(delivery, Arc::new(b), rt);
    }
    #[cfg(windows)]
    {
        let (click, _perm) = callbacks(&delivery, "toast");
        match windows::WinBackend::new(click) {
            Ok(b) => run(delivery, Arc::new(b), rt),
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
