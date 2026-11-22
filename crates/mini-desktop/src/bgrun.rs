//! Background Mini at run time: the main-thread side (the icon, hiding the main window, the macOS Dock icon) and the watcher that
//! keeps it in step with the host (settings, counts, the login item). The decisions themselves are in `background.rs` and
//! `login.rs`; this file only applies them.

use crate::app::UserEvent;
use crate::background::{self, CloseDecision, Closing};
use crate::login::{self, LoginStatus};
use crate::native::Native;
use crate::tray::{self, Tray};
use mini_host::background::{Background, Snapshot};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tao::event_loop::{EventLoopProxy, EventLoopWindowTarget};

/// What this computer can do, shared between the main thread (the icon) and the watcher (the login item).
pub(crate) struct Facts {
    pub tray: Result<(), String>,
    /// `(backend name, status)`; `None` when no way to start at login was found.
    pub login: Option<(String, LoginStatus)>,
}

impl Facts {
    pub fn report(&self, bg: &Background) {
        bg.report_platform(background::platform_report(&self.tray, self.login.as_ref().map(|(n, s)| (n.as_str(), s))));
    }
}

pub(crate) type SharedFacts = Arc<Mutex<Facts>>;

/// Where the profile and the default profile are, for the login entry's command line.
#[derive(Clone)]
pub(crate) struct Paths {
    pub profile: PathBuf,
    pub default_profile: PathBuf,
}

/// Read what the OS says about the login item and the tray host, before the window opens.
pub(crate) fn initial_facts(paths: &Paths) -> Facts {
    let login = login::platform_backend(&paths.profile, &paths.default_profile).ok().map(|b| (b.name().to_string(), b.status()));
    Facts { tray: tray::host_available(), login }
}

/// Run on a blocking thread: bring the login item in line with the setting, return `(backend name, status)`.
fn sync_login(paths: &Paths, want: bool) -> Option<(String, LoginStatus)> {
    match login::platform_backend(&paths.profile, &paths.default_profile) {
        Ok(b) => {
            let st = login::reconcile(b.as_ref(), want);
            tracing::info!(backend = b.name(), want, status = st.code(), "start at login");
            Some((b.name().to_string(), st))
        }
        Err(e) => {
            tracing::warn!("start at login: {e}");
            None
        }
    }
}

/// The watcher: re-reads the snapshot when the host says something changed (and every few seconds, for counts nobody announces),
/// sends changes to the main thread, keeps the login item in step with its setting, and turns second-launch requests into
/// `UserEvent::OpenRequest`. Runs on the host's runtime until the process ends.
pub(crate) async fn watch(bg: Background, proxy: EventLoopProxy<UserEvent>, facts: SharedFacts, paths: Paths) {
    let proxy = Mutex::new(proxy);
    let send = |e: UserEvent| {
        let _ = proxy.lock().unwrap_or_else(|p| p.into_inner()).send_event(e);
    };
    let mut events = bg.events();
    let mut opens = bg.open_requests();
    let mut last: Option<Snapshot> = None;
    let mut login_wanted: Option<bool> = None;
    loop {
        let snap = bg.snapshot();
        if login_wanted != Some(snap.prefs.start_at_login) {
            login_wanted = Some(snap.prefs.start_at_login);
            let (p, want) = (paths.clone(), snap.prefs.start_at_login);
            if let Ok(found) = tokio::task::spawn_blocking(move || sync_login(&p, want)).await {
                facts.lock().unwrap_or_else(|p| p.into_inner()).login = found;
            }
            facts.lock().unwrap_or_else(|p| p.into_inner()).report(&bg);
        }
        if last.as_ref() != Some(&snap) {
            last = Some(snap.clone());
            send(UserEvent::Background(snap));
        }
        tokio::select! {
            r = events.recv() => {
                if let Err(tokio::sync::broadcast::error::RecvError::Closed) = r { return; }
                // A burst of events is one re-read.
                tokio::time::sleep(Duration::from_millis(150)).await;
                while events.try_recv().is_ok() {}
            }
            r = opens.recv() => {
                if let Err(tokio::sync::broadcast::error::RecvError::Closed) = r { return; }
                send(UserEvent::OpenRequest);
            }
            _ = tokio::time::sleep(Duration::from_secs(5)) => {}
        }
    }
}

/// The main-thread side. One per process.
pub(crate) struct BgRuntime {
    proxy: EventLoopProxy<UserEvent>,
    bg: Background,
    facts: SharedFacts,
    snap: Snapshot,
    tray: Option<Tray>,
    /// What the icon should carry; kept here so an icon made later starts with it.
    mark: crate::glance::TrayMark,
    /// macOS: is the Dock icon shown now?
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    dock_shown: bool,
}

impl BgRuntime {
    pub fn new(proxy: EventLoopProxy<UserEvent>, bg: Background, facts: SharedFacts, snap: Snapshot) -> Self {
        BgRuntime { proxy, bg, facts, snap, tray: None, mark: Default::default(), dock_shown: true }
    }

    /// The main shell's glance model changed what is waiting: redraw the icon's mark.
    pub fn set_mark(&mut self, mark: crate::glance::TrayMark) {
        self.mark = mark;
        if let Some(t) = self.tray.as_mut() {
            t.set_mark(mark);
        }
    }

    /// Is the icon on screen? Without it a hidden Mini would be invisible, so closing the last window quits.
    pub fn icon_shown(&self) -> bool {
        self.tray.is_some()
    }

    /// A new snapshot from the host: draw or remove the icon, redraw its menu.
    pub fn apply(&mut self, snap: Snapshot) {
        self.snap = snap;
        let want = self.snap.prefs.keep_running && self.snap.prefs.allowed;
        if want && self.tray.is_none() {
            // The icon is made only where something will draw it; a host that vanished leaves "keep running" stored but unusable.
            let host = tray::host_available();
            match host.and_then(|()| Tray::new(&self.proxy, &self.snap)) {
                Ok(t) => {
                    tracing::info!("background Mini: the {} icon is up", tray::area_name());
                    self.tray = Some(t);
                    self.set_tray_fact(Ok(()));
                }
                Err(e) => {
                    tracing::warn!("background Mini: no icon, so closing the last window will quit: {e}");
                    self.set_tray_fact(Err(e));
                }
            }
        } else if !want && self.tray.is_some() {
            // Dropping the icon removes it. (Nothing here can hide it while the setting is on.)
            self.tray = None;
            tracing::info!("background Mini is off: the icon is gone");
        }
        if let Some(t) = self.tray.as_mut() {
            t.update(&self.snap);
            t.set_mark(self.mark);
        }
    }

    fn set_tray_fact(&self, tray: Result<(), String>) {
        let mut f = self.facts.lock().unwrap_or_else(|p| p.into_inner());
        if f.tray != tray {
            f.tray = tray;
            f.report(&self.bg);
        }
    }

    /// The main window asked to close (its close button, Cmd-W, the shell's own close, Alt-F4). It hides while a pop-out is
    /// open (whatever the background setting) or background Mini is usable; otherwise Mini quits.
    pub fn close_main(&mut self, native: &mut Native) -> CloseDecision {
        let other_pops = native.pop_count();
        let d = background::close_decision(&Closing { is_main: true, prefs: self.snap.prefs, icon_shown: self.icon_shown(), main_visible: native.main_visible(), other_pops });
        if d == CloseDecision::HideMain {
            native.hide_main();
            let why = if background::background_usable(&self.snap.prefs, self.icon_shown()) { "background" } else { "other windows" };
            tracing::info!(windows = other_pops, why, "the main window is hidden and Mini keeps running");
        }
        d
    }

    /// A pop-out asked to close (its button, Cmd-W, the shell's close). Decide before the window is removed.
    pub fn close_pop(&mut self, native: &Native) -> CloseDecision {
        background::close_decision(&Closing {
            is_main: false,
            prefs: self.snap.prefs,
            icon_shown: self.icon_shown(),
            main_visible: native.main_visible(),
            other_pops: native.pop_count().saturating_sub(1),
        })
    }

    /// Show the main window (the icon, a second launch, macOS reopen).
    pub fn open(&mut self, native: &Native, target: &EventLoopWindowTarget<UserEvent>) {
        self.set_dock(true, target);
        native.focus_main();
    }

    /// Macos: the Dock icon is hidden while no window is open in background mode (activation policy accessory) and returns with the next.
    /// Elsewhere there is no Dock, and this does nothing.
    pub fn sync_dock(&mut self, native: &Native, target: &EventLoopWindowTarget<UserEvent>) {
        let active = self.icon_shown() && self.snap.prefs.keep_running;
        let shown = background::dock_visible(active, native.main_visible(), native.pop_count());
        self.set_dock(shown, target);
    }

    #[cfg(target_os = "macos")]
    fn set_dock(&mut self, shown: bool, target: &EventLoopWindowTarget<UserEvent>) {
        use tao::platform::macos::{ActivationPolicy, EventLoopWindowTargetExtMacOS};
        if self.dock_shown == shown {
            return;
        }
        self.dock_shown = shown;
        target.set_activation_policy_at_runtime(if shown { ActivationPolicy::Regular } else { ActivationPolicy::Accessory });
    }

    #[cfg(not(target_os = "macos"))]
    fn set_dock(&mut self, _shown: bool, _target: &EventLoopWindowTarget<UserEvent>) {}

    /// Mark the Dock as hidden at launch (the event loop was started with the accessory policy).
    #[cfg(target_os = "macos")]
    pub fn started_without_dock(&mut self) {
        self.dock_shown = false;
    }
}

/// The path of the default profile, for `Paths`.
pub(crate) fn paths(profile: &Path) -> Paths {
    Paths { profile: profile.to_path_buf(), default_profile: mini_host::default_profile_dir() }
}

/// macOS only: was this process started by the `SMAppService` login item (which cannot pass `--background`)? See `login::started_by_login_item`.
#[cfg(target_os = "macos")]
pub(crate) fn launched_by_login_item(facts: &SharedFacts) -> bool {
    let enabled = matches!(facts.lock().unwrap_or_else(|p| p.into_inner()).login, Some((_, LoginStatus::On)));
    login::started_by_login_item(enabled)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn launched_by_login_item(_facts: &SharedFacts) -> bool {
    false
}
