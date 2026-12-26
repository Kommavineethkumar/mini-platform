//! Background Mini at run time: the main-thread side (the icon, hiding the main window, the macOS Dock icon) and the watcher that
//! keeps it in step with the host (settings, counts, the login item). The decisions themselves are in `background.rs` and
//! `login.rs`; this file only applies them.

use crate::app::UserEvent;
use crate::background::{self, CloseDecision, Closing};
use crate::login::{self, LoginStatus};
use crate::native::Native;
use crate::tray::{self, Tray};
use mini_contract::Event as HostEvent;
use mini_host::background::{Background, Glance, Snapshot};
use mini_host::own_apps::OwnApps;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tao::event_loop::{EventLoopProxy, EventLoopWindowTarget};
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::watch;
use tokio::time::Instant;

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
pub(crate) async fn watch(bg: Background, proxy: EventLoopProxy<UserEvent>, facts: SharedFacts, paths: Paths, shown: watch::Receiver<bool>) {
    let proxy = Mutex::new(proxy);
    let send = |e: UserEvent| {
        let _ = proxy.lock().unwrap_or_else(|p| p.into_inner()).send_event(e);
    };
    let mut wait = Wait::new(bg.events(), bg.open_requests(), shown, LIVE);
    let mut last: Option<Snapshot> = None;
    let mut login_wanted: Option<bool> = None;
    loop {
        let snap = bg.snapshot();
        let at = Instant::now() + wait.poll(snap.glance.paused_until, mini_contract::now_ms());
        let want = snap.prefs.start_at_login;
        // The icon and the lock state first: the login item below waits on the OS.
        if last.as_ref() != Some(&snap) {
            last = Some(snap.clone());
            send(UserEvent::Background(snap));
        }
        if login_wanted != Some(want) {
            login_wanted = Some(want);
            let p = paths.clone();
            if let Ok(found) = tokio::task::spawn_blocking(move || sync_login(&p, want)).await {
                facts.lock().unwrap_or_else(|p| p.into_inner()).login = found;
            }
            facts.lock().unwrap_or_else(|p| p.into_inner()).report(&bg);
        }
        if !wait.until_read(at, &|| send(UserEvent::OpenRequest)).await {
            return;
        }
    }
}

/// How often the watcher reads with nobody asking, and how long a burst of host events is gathered into one read.
#[derive(Clone, Copy)]
pub(crate) struct Pace {
    /// While the icon or a window is on screen (they show the counts).
    pub shown: Duration,
    /// While nothing is.
    pub hidden: Duration,
    pub burst: Duration,
}

pub(crate) const LIVE: Pace = Pace { shown: Duration::from_secs(30), hidden: Duration::from_secs(60), burst: Duration::from_millis(150) };

/// Can a host event change the snapshot: the settings and the org's say (`prefs`), the lock, or a count (approvals,
/// services, routines, background work, the pause)? Services, schedules and background work announce themselves with one
/// `background.changed`; the other kinds below are the ones that carry the rest (the pause is a setting, an app turned off
/// or removed takes its work with it, the workspace decides which routines count). Anything else (webview frames, models,
/// runs starting and ending, the activity log) neither reads nor moves the poll. A kind missing here, or a lagged
/// receiver, is still caught: a lag reads at once, and the poll catches the rest at most one poll late.
pub(crate) fn moves_snapshot(e: &HostEvent) -> bool {
    let k = e.kind.as_str();
    matches!(
        k,
        mini_host::background::CHANGED_EVENT
            | "settings.changed"
            | "apps.changed"
            | "resume"
            | "vault.status"
            | "dataProtection.changed"
            | "rules.changed"
            | "context.changed"
            | "contexts.changed"
    ) || k.starts_with("request.")
}

/// What the watcher waits on between two reads of the snapshot.
pub(crate) struct Wait {
    events: broadcast::Receiver<Arc<HostEvent>>,
    opens: broadcast::Receiver<()>,
    /// Is the icon or a window on screen? Sent by the main thread (`BgRuntime::sync_shown`).
    shown: watch::Receiver<bool>,
    /// False once the main thread is gone: then only events and the poll wake the watcher.
    shown_live: bool,
    pace: Pace,
    /// [`moves_snapshot`]; a field so the benches can replay the old "every event" rule.
    moves: fn(&HostEvent) -> bool,
}

impl Wait {
    pub fn new(events: broadcast::Receiver<Arc<HostEvent>>, opens: broadcast::Receiver<()>, shown: watch::Receiver<bool>, pace: Pace) -> Self {
        Wait { events, opens, shown, shown_live: true, pace, moves: moves_snapshot }
    }

    /// How long until the next read nobody asked for: sooner when a pause runs out first.
    pub fn poll(&self, paused_until: Option<i64>, now: i64) -> Duration {
        let every = if self.shown_live && *self.shown.borrow() { self.pace.shown } else { self.pace.hidden };
        match paused_until {
            Some(until) => Duration::from_millis((until - now).clamp(100, every.as_millis() as i64) as u64),
            None => every,
        }
    }

    /// Wait until the snapshot is worth reading again: a host event that can change it (a burst is one read), or the
    /// poll at `at`. Requests to show a window go to `open` meanwhile. `false`: the host is gone.
    pub async fn until_read(&mut self, at: Instant, open: &(dyn Fn() + Sync)) -> bool {
        loop {
            tokio::select! {
                r = self.events.recv() => match r {
                    Err(RecvError::Closed) => return false,
                    // Unrelated traffic neither reads nor moves the poll.
                    Ok(e) if !(self.moves)(&e) => {}
                    // A missed event (`Lagged`) may have been one that matters.
                    _ => {
                        tokio::time::sleep(self.pace.burst).await;
                        while self.events.try_recv().is_ok() {}
                        return true;
                    }
                },
                r = self.opens.recv() => match r {
                    Err(RecvError::Closed) => return false,
                    _ => open(),
                },
                // Something came on screen: show fresh counts rather than the ones from up to a hidden poll ago.
                r = self.shown.changed(), if self.shown_live => match r {
                    Err(_) => self.shown_live = false,
                    Ok(()) => {
                        if *self.shown.borrow_and_update() {
                            return true;
                        }
                    }
                },
                _ = tokio::time::sleep_until(at) => return true,
            }
        }
    }
}

/// How often Mini looks at how many standalone apps (Fledge's satellites) are open.
pub(crate) const STANDALONE_EVERY: Duration = Duration::from_secs(2);

/// The standalone apps' watcher: tells the main thread how many are open whenever that changes
/// ([`UserEvent::Standalone`]), and once more when a start for them (`--for-own-apps`) has waited
/// [`background::FIRST_BEAT_WAIT`] for the first, so the engine can end when nothing needs it
/// ([`background::engine_done`]). Runs on the host's runtime until the event loop is gone.
pub(crate) async fn watch_standalone(own: Arc<OwnApps>, proxy: EventLoopProxy<UserEvent>, for_own_apps: bool) {
    let started = Instant::now();
    let mut waited = !for_own_apps;
    let mut last: Option<usize> = None;
    loop {
        tokio::time::sleep(STANDALONE_EVERY).await;
        let open = own.live_count();
        let first_wait_over = !waited && started.elapsed() >= background::FIRST_BEAT_WAIT;
        if last == Some(open) && !first_wait_over {
            continue;
        }
        waited |= first_wait_over;
        last = Some(open);
        if proxy.send_event(UserEvent::Standalone(open)).is_err() {
            return;
        }
    }
}

/// What the main thread knows at launch without reading the counts: the settings (enough for `start_hidden` and closing
/// the window), and "locked" until the watcher's first full snapshot says otherwise, so nothing shows or watches what it
/// should not in between.
pub(crate) fn startup_snapshot(bg: &Background) -> Snapshot {
    Snapshot { prefs: bg.prefs(), glance: Glance { locked: true, ..Default::default() } }
}

/// How long an answer to "may the icon move?" holds while it moves.
const MOVES_AGE: Duration = Duration::from_secs(5);

/// The main-thread side. One per process.
pub(crate) struct BgRuntime {
    proxy: EventLoopProxy<UserEvent>,
    bg: Background,
    facts: SharedFacts,
    snap: Snapshot,
    tray: Option<Tray>,
    /// What the main shell's glance model says for the icon; kept here so an icon made later starts with it.
    mark: crate::glance::TrayMark,
    working: bool,
    /// Whether the icon moves, and when it was last asked whether it may.
    lively: crate::unfold_dock::Pref,
    moves_read: Option<std::time::Instant>,
    /// macOS: is the Dock icon shown now?
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    dock_shown: bool,
    /// Is the icon or a window on screen? The watcher reads less often while nothing is.
    shown: watch::Sender<bool>,
    /// Fledge's satellites (none in a desktop rehearsal): while any is open, closing or quitting Mini keeps its engine.
    own_apps: Option<Arc<OwnApps>>,
    /// Mini's engine runs only for standalone apps, with no window of its own (started for them, or the person quit Mini
    /// while they were open), until a window of Mini's is on screen again.
    serving_standalone: bool,
    /// The person quit Mini while standalone apps were open, and has not opened a window of Mini's since.
    quit_asked: bool,
}

impl BgRuntime {
    pub fn new(proxy: EventLoopProxy<UserEvent>, bg: Background, facts: SharedFacts, snap: Snapshot) -> Self {
        BgRuntime { proxy, bg, facts, snap, tray: None, mark: Default::default(), working: false, lively: Default::default(), moves_read: None, dock_shown: true, shown: watch::channel(true).0, own_apps: None, serving_standalone: false, quit_asked: false }
    }

    /// Count Fledge's satellites through the host's own record of their beats.
    pub fn with_own_apps(mut self, own_apps: Arc<OwnApps>) -> Self {
        self.own_apps = Some(own_apps);
        self
    }

    /// Standalone apps open now.
    pub fn standalone(&self) -> usize {
        self.own_apps.as_ref().map_or(0, |o| o.live_count())
    }

    /// This run was started for standalone apps (`--for-own-apps`): no window and no Dock icon of Mini's own.
    pub fn started_for_own_apps(&mut self) {
        self.serving_standalone = true;
    }

    /// The person quit Mini while standalone apps use it, and its windows have gone: the engine stays for them, with no
    /// Dock icon of Mini's own, and ends with the last of them even if background Mini is on.
    pub fn step_back(&mut self) {
        self.serving_standalone = true;
        self.quit_asked = true;
    }

    /// What decides whether Mini's engine ends now ([`background::engine_done`]).
    pub fn engine(&self, native: &Native, standalone: usize, seen_standalone: bool, for_own_apps: bool, since_launch: Duration) -> background::Engine {
        background::Engine {
            own_window: native.main_visible() || native.pop_count() > 0,
            background: background::background_usable(&self.snap.prefs, self.icon_shown()),
            quit_asked: self.quit_asked,
            standalone,
            seen_standalone,
            for_own_apps,
            since_launch,
        }
    }

    /// The last snapshot applied (at launch: the settings only, see `startup_snapshot`).
    pub fn snapshot(&self) -> &Snapshot {
        &self.snap
    }

    /// For the watcher: whether anything that shows the counts is on screen.
    pub fn shown_watch(&self) -> watch::Receiver<bool> {
        self.shown.subscribe()
    }

    /// Tell the watcher whether the icon or a window is on screen. Cheap; called once per pass of the event loop.
    pub fn sync_shown(&self, native: &Native) {
        let now = self.icon_shown() || native.main_visible() || native.pop_count() > 0;
        self.shown.send_if_modified(|v| std::mem::replace(v, now) != now);
    }

    /// The main shell's glance model changed what is waiting or whether something is at work: redraw the icon.
    pub fn set_glance(&mut self, mark: crate::glance::TrayMark, working: bool) {
        (self.mark, self.working) = (mark, working);
        self.draw_look();
    }

    /// Whether the icon moves (lab `labs.unfold`, the motion setting): the shell said so, or this is a start with what it said last.
    pub fn set_motion(&mut self, pref: crate::unfold_dock::Pref) {
        self.lively = pref;
        self.moves_read = None;
    }

    /// Keep the icon's movement going. Says when the event loop has to come back for it; `None` while the icon rests.
    pub fn tick_icon(&mut self, now: std::time::Instant) -> Option<std::time::Instant> {
        // The system's own wishes (reduced motion, power saving) are read when something starts to move and now and then while it does.
        if self.moves_read.is_none_or(|t| now.saturating_duration_since(t) > MOVES_AGE && self.tray.as_ref().is_some_and(|t| t.is_due(now))) {
            self.read_moves(now);
        }
        self.tray.as_mut()?.tick(now)
    }

    fn read_moves(&mut self, now: std::time::Instant) {
        self.moves_read = Some(now);
        if let Some(t) = self.tray.as_mut() {
            t.set_moves(tray::moves(self.lively));
        }
    }

    /// The menu bar window comes out of the icon.
    pub fn icon_opened(&mut self) {
        self.read_moves(std::time::Instant::now());
        if let Some(t) = self.tray.as_mut() {
            t.press();
        }
    }

    /// The icon as the glance model and the snapshot (is background work paused?) have it now.
    fn draw_look(&mut self) {
        let g = &self.snap.glance;
        let look = crate::glance::TrayLook { face: crate::glance::tray_face(self.working, g.paused_until.is_some(), g.locked), mark: self.mark };
        if self.tray.as_ref().is_some_and(|t| t.look() != look) {
            self.read_moves(std::time::Instant::now());
        }
        if let Some(t) = self.tray.as_mut() {
            t.set_look(look);
        }
    }

    /// Is the icon on screen? Without it a hidden Mini would be invisible, so closing the last window quits.
    pub fn icon_shown(&self) -> bool {
        self.tray.is_some()
    }

    /// Where the icon is on screen, when there is one and the system says.
    pub fn icon_rect(&self) -> Option<(f64, f64, f64, f64)> {
        self.tray.as_ref().and_then(Tray::rect)
    }

    /// A new snapshot from the host: draw or remove the icon, redraw its menu.
    pub fn apply(&mut self, snap: Snapshot) {
        self.snap = snap;
        let want = background::wants_icon(&self.snap.prefs);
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
        }
        self.draw_look();
    }

    /// A tray host came or went: put the icon up, or take it down, and let Settings know which it is.
    #[cfg(target_os = "linux")]
    pub fn tray_host_changed(&mut self) {
        let host = tray::host_available();
        if host.is_err() && self.tray.take().is_some() {
            tracing::info!("the system tray is gone, and Mini's icon with it");
        }
        self.set_tray_fact(host);
        self.apply(self.snap.clone());
    }

    fn set_tray_fact(&self, tray: Result<(), String>) {
        let mut f = self.facts.lock().unwrap_or_else(|p| p.into_inner());
        if f.tray != tray {
            f.tray = tray;
            f.report(&self.bg);
        }
    }

    /// The main window asked to close (its close button, Cmd-W, the shell's own close, Alt-F4). It hides while a pop-out or
    /// a standalone app is open (whatever the background setting) or background Mini is usable; otherwise Mini quits.
    pub fn close_main(&mut self, native: &mut Native) -> CloseDecision {
        let other_pops = native.pop_count();
        let standalone = self.standalone();
        let d = background::close_decision(&Closing { is_main: true, prefs: self.snap.prefs, icon_shown: self.icon_shown(), main_visible: native.main_visible(), other_pops, standalone });
        if d == CloseDecision::HideMain {
            native.hide_main();
            let why = if other_pops > 0 {
                "other windows"
            } else if standalone > 0 {
                "standalone apps"
            } else {
                "background"
            };
            tracing::info!(windows = other_pops, standalone, why, "the main window is hidden and Mini keeps running");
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
            standalone: self.standalone(),
        })
    }

    /// Show the main window (the icon, a second launch, macOS reopen).
    pub fn open(&mut self, native: &Native, target: &EventLoopWindowTarget<UserEvent>) {
        self.serving_standalone = false;
        self.quit_asked = false;
        self.set_dock(true, target);
        native.focus_main();
    }

    /// Macos: the Dock icon is hidden while no window is open in background mode, or while Mini only serves standalone apps
    /// (activation policy accessory), and returns with the next window. Elsewhere there is no Dock, and this does nothing.
    pub fn sync_dock(&mut self, native: &Native, target: &EventLoopWindowTarget<UserEvent>) {
        let (main_visible, pops) = (native.main_visible(), native.pop_count());
        if main_visible || pops > 0 {
            // A window of Mini's is on screen again, however it came: Mini is itself again.
            self.serving_standalone = false;
            self.quit_asked = false;
        }
        let active = self.icon_shown() && self.snap.prefs.keep_running;
        // The count is read only while no window of Mini's is open, when it can matter.
        let serving = !main_visible && pops == 0 && (self.serving_standalone || self.standalone() > 0);
        let shown = background::dock_visible(active, serving, main_visible, pops);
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(kind: &str, payload: serde_json::Value) -> Arc<HostEvent> {
        Arc::new(HostEvent::new(kind, payload))
    }

    fn activity(kind: &str) -> Arc<HostEvent> {
        ev("activity.appended", json!({ "activity": { "kind": kind } }))
    }

    const SLOW: Pace = Pace { shown: Duration::from_secs(30), hidden: Duration::from_secs(60), burst: Duration::from_millis(5) };

    fn wait(pace: Pace) -> (Wait, broadcast::Sender<Arc<HostEvent>>, broadcast::Sender<()>, watch::Sender<bool>) {
        let (etx, erx) = broadcast::channel(256);
        let (otx, orx) = broadcast::channel(4);
        let (stx, srx) = watch::channel(true);
        (Wait::new(erx, orx, srx, pace), etx, otx, stx)
    }

    #[test]
    fn ignores_unrelated_kinds() {
        // Before: the watcher read on `schedule.*`/`service.*` log wording and on every run starting or ending.
        for e in [
            ev("webview.frame", json!({})),
            ev("models.changed", json!({})),
            ev("storage.changed", json!({})),
            activity("action.invoke"),
            ev("activity.appended", json!({})),
            activity("schedule.set"),
            activity("schedule.removed"),
            activity("service.start"),
            ev("schedule.fired", json!({})),
            ev("running.changed", json!({})),
        ] {
            assert!(!moves_snapshot(&e), "{}", e.kind);
        }
        for e in [
            ev(mini_host::background::CHANGED_EVENT, json!({ "what": "schedule" })),
            ev("background.changed", json!({ "what": "service" })),
            ev("settings.changed", json!({})),
            ev("apps.changed", json!({})),
            ev("request.created", json!({})),
            ev("request.decided", json!({})),
            ev("vault.status", json!({ "locked": true })),
            ev("dataProtection.changed", json!({ "state": "locked" })),
            ev("contexts.changed", json!({})),
        ] {
            assert!(moves_snapshot(&e), "{}", e.kind);
        }
    }

    #[tokio::test]
    async fn re_reads_on_settings_changed_and_not_on_unrelated_traffic() {
        let (mut w, etx, _otx, _stx) = wait(SLOW);
        let at = Instant::now() + Duration::from_secs(30);
        // Unrelated traffic: no read.
        for _ in 0..20 {
            etx.send(ev("webview.frame", json!({}))).unwrap();
        }
        assert!(tokio::time::timeout(Duration::from_millis(100), w.until_read(at, &|| ())).await.is_err());
        etx.send(ev("settings.changed", json!({ "keys": ["background.keepRunning"] }))).unwrap();
        let r = tokio::time::timeout(Duration::from_secs(5), w.until_read(at, &|| ())).await;
        assert_eq!(r.ok(), Some(true));
    }

    #[tokio::test]
    async fn a_missed_event_still_reads_and_a_gone_host_ends_the_watcher() {
        let (etx, erx) = broadcast::channel(1);
        let (otx, orx) = broadcast::channel(1);
        let (_stx, srx) = watch::channel(true);
        let mut w = Wait::new(erx, orx, srx, SLOW);
        let at = Instant::now() + Duration::from_secs(30);
        // Two unrelated events into a channel of one: the receiver lags, and a lagged event may have mattered.
        etx.send(ev("webview.frame", json!({}))).unwrap();
        etx.send(ev("webview.frame", json!({}))).unwrap();
        assert_eq!(tokio::time::timeout(Duration::from_secs(5), w.until_read(at, &|| ())).await.ok(), Some(true));
        drop((etx, otx));
        assert_eq!(tokio::time::timeout(Duration::from_secs(5), w.until_read(at, &|| ())).await.ok(), Some(false));
    }

    #[tokio::test]
    async fn polls_slower_while_nothing_is_on_screen_and_reads_when_something_shows() {
        let (mut w, _etx, _otx, stx) = wait(SLOW);
        assert_eq!(w.poll(None, 0), Duration::from_secs(30));
        // A pause that runs out first still wins.
        assert_eq!(w.poll(Some(2_000), 0), Duration::from_secs(2));
        stx.send(false).unwrap();
        let at = Instant::now() + Duration::from_secs(30);
        // Going off screen is not a reason to read.
        assert!(tokio::time::timeout(Duration::from_millis(50), w.until_read(at, &|| ())).await.is_err());
        assert_eq!(w.poll(None, 0), Duration::from_secs(60));
        assert_eq!(w.poll(Some(2_000), 0), Duration::from_secs(2));
        stx.send(true).unwrap();
        assert_eq!(tokio::time::timeout(Duration::from_secs(5), w.until_read(at, &|| ())).await.ok(), Some(true));
        assert_eq!(w.poll(None, 0), Duration::from_secs(30));
        // The main thread gone: hidden pace, and its closed channel does not spin the loop.
        drop(stx);
        assert!(tokio::time::timeout(Duration::from_millis(50), w.until_read(at, &|| ())).await.is_err());
        assert_eq!(w.poll(None, 0), Duration::from_secs(60));
    }

    #[tokio::test]
    async fn open_requests_still_pass_through_while_waiting() {
        let (mut w, _etx, otx, _stx) = wait(SLOW);
        let opened = std::sync::atomic::AtomicUsize::new(0);
        otx.send(()).unwrap();
        let at = Instant::now() + Duration::from_millis(100);
        let open = || {
            opened.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        };
        assert!(w.until_read(at, &open).await);
        assert_eq!(opened.load(std::sync::atomic::Ordering::Relaxed), 1);
    }

    /// Reads over `span` with nothing but the poll and `feed` (time scaled: 1 ms here is 1 s live).
    async fn count_reads(mut w: Wait, span: Duration, feed: impl std::future::Future<Output = ()> + Send + 'static) -> usize {
        let feeder = tokio::spawn(feed);
        let end = Instant::now() + span;
        let mut reads = 0;
        loop {
            let at = Instant::now() + w.poll(None, 0);
            match tokio::time::timeout_at(end, w.until_read(at, &|| ())).await {
                Ok(true) => reads += 1,
                _ => break,
            }
        }
        feeder.abort();
        reads
    }

    /// `cargo test -p mini-desktop bench_watcher -- --ignored --nocapture`. Live paces scaled 1000:1 (10 min = 600 ms).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore]
    async fn bench_watcher_reads() {
        let scaled = |p: Pace| Pace { shown: p.shown / 1000, hidden: p.hidden / 1000, burst: Duration::from_millis(1) };
        let old = scaled(Pace { shown: Duration::from_secs(30), hidden: Duration::from_secs(30), burst: LIVE.burst });
        let new = scaled(LIVE);
        for (name, pace, legacy) in [("before", old, true), ("after", new, false)] {
            // Idle for 10 min with nothing on screen.
            let (mut w, _etx, _otx, stx) = wait(pace);
            if legacy {
                w.moves = |_| true;
            }
            stx.send(false).unwrap();
            let idle = count_reads(w, Duration::from_millis(600), async {}).await;
            // 100 unrelated events, each its own burst, with the poll out of the way.
            let (mut w, etx, _otx, _stx2) = wait(Pace { shown: Duration::from_secs(60), ..pace });
            if legacy {
                w.moves = |_| true;
            }
            let feed = async move {
                for _ in 0..100 {
                    let _ = etx.send(ev("webview.frame", json!({})));
                    tokio::time::sleep(Duration::from_millis(4)).await;
                }
            };
            let unrelated = count_reads(w, Duration::from_millis(600), feed).await;
            eprintln!("watcher {name}: idle reads per 10 min (hidden) = {idle}, reads per 100 unrelated events = {unrelated}");
        }
    }
}
