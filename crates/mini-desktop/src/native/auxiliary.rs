//! Floating palette, menu bar and island windows, including their clipboard lifecycle.
use super::*;
use crate::capabilities::Display;

/// What asked for the menu bar window. The rectangles are the icon's, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MenubarAsk {
    /// A click on the icon.
    Icon((f64, f64, f64, f64)),
    /// Its key or a command; `None` when there is no icon or the system does not say where it is.
    Key(Option<(f64, f64, f64, f64)>),
}

/// Where the menu bar window is between two events.
#[derive(Debug, Default, Clone, Copy)]
pub(super) struct Menubar {
    /// The point it hangs from and the screen it may use, while it hangs.
    pub at: Option<((f64, f64, f64, f64), MonitorRect)>,
    /// The corner it was last put at by Mini. Further away than [`TORN`] in a `drag`, the person has torn it off.
    pub placed: Option<(f64, f64)>,
    pub drag: Drag,
    /// Torn off, or asked to stay: it no longer closes by itself, and opens again where it was left.
    pub kept: bool,
    /// When it last lost the keyboard.
    pub left: Option<Instant>,
    /// Kept, and the person is working elsewhere: what it shows is read afresh when they come back to it.
    pub away: bool,
    /// It is coming out of its icon: from where, and the latest moment it may still be on its way.
    pub unfold: Option<((f64, bool), Instant)>,
    /// It is on screen but not to be seen until then: what its page last drew is the finished window of the time before.
    pub veiled: Option<Instant>,
    /// It is fading smoothly in (when not unfolding out of its icon).
    pub entering: Option<FadeIn>,
    /// It is on its way off the screen.
    pub leaving: Option<Leave>,
    /// What the desktop draws under its page (the glass and the shadow, macOS) is taken away.
    pub bare: bool,
    /// Its height is on the way to the one last fitted.
    pub height: Option<Glide>,
    /// The system may be asking the person about the microphone, until then at the latest; and whether that took the keyboard.
    pub asking: Option<Instant>,
    pub asked_away: bool,
}

/// How the window leaves the screen. It is closed from the first moment of it (`AuxWin::shown`), takes no press any more, and opened
/// again it comes back from where it is.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Leave {
    /// Back into its icon, as it came: its page plays that and says when it is over. Gone at this moment, whatever the page does.
    Fold(Instant),
    /// It fades: it has no icon to go back into (the person kept it somewhere else), or the lab with that motion is off.
    Fade(Fade),
}

impl Leave {
    /// When it needs the event loop.
    fn next(self) -> Instant {
        match self {
            Leave::Fold(by) => by,
            Leave::Fade(f) => f.next,
        }
    }
}

/// Have the event loop come round at `at`. On Linux it sleeps until something happens, whatever moment it was asked to wait for
/// (`ControlFlow::WaitUntil` in tao's GTK loop), and a window that leaves would stay there, faint and not to be pressed.
fn wake_by(at: Instant) {
    #[cfg(target_os = "linux")]
    gtk::glib::timeout_add_local_once(at.saturating_duration_since(Instant::now()) + std::time::Duration::from_millis(1), || {});
    #[cfg(not(target_os = "linux"))]
    let _ = at;
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Fade {
    since: Instant,
    next: Instant,
}

impl Fade {
    pub(super) const LASTS: std::time::Duration = std::time::Duration::from_millis(180);

    pub(super) fn new(now: Instant) -> Fade {
        Fade { since: now, next: now }
    }

    /// How much of it still shows at `now`; `None`: nothing. Smoothstep eases out both ends so it never snaps off.
    pub(super) fn at(&self, now: Instant) -> Option<f64> {
        let t = now.saturating_duration_since(self.since).as_secs_f64() / Self::LASTS.as_secs_f64();
        (t < 1.0).then_some(1.0 - t * t * (3.0 - 2.0 * t))
    }
}

/// Smooth native window fade-in when not unfolding out of the icon: holds one frame at `HARDLY` when waking a reused
/// window so the webview paints fresh content before becoming visible, eliminating any stale-frame flash.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct FadeIn {
    since: Instant,
    from: f64,
    next: Instant,
}

impl FadeIn {
    const WAIT: std::time::Duration = std::time::Duration::from_millis(16);
    pub(super) const LASTS: std::time::Duration = std::time::Duration::from_millis(160);

    pub(super) fn new(now: Instant, from: f64, wait: bool) -> FadeIn {
        let since = if wait { now + Self::WAIT } else { now };
        FadeIn { since, from: from.clamp(0.0, 1.0), next: since }
    }

    /// The alpha at `now`, and whether the fade-in has completed.
    pub(super) fn at(&self, now: Instant) -> (f64, bool) {
        if now < self.since {
            return (self.from, false);
        }
        let t = now.saturating_duration_since(self.since).as_secs_f64() / Self::LASTS.as_secs_f64();
        if t >= 1.0 {
            return (1.0, true);
        }
        let ease = 1.0 - (1.0 - t).powi(3);
        (self.from + (1.0 - self.from) * ease, false)
    }
}

/// How the window leaves: `hangs` from its icon, or is somewhere else. `calm`: the system asks for less motion. `None`: at once, where
/// nothing may move, and `at_once`, when it has to be off the screen now (Mini locks, a picture of the screen, a saved battery).
pub(super) fn leave(pref: crate::unfold_dock::Pref, calm: bool, at_once: bool, hangs: bool, now: Instant) -> Option<Leave> {
    if at_once || !(crate::unfold_dock::Pref { on: true, ..pref }).flies(calm) {
        return None;
    }
    if pref.on && hangs {
        return Some(Leave::Fold(now + FOLD_WAIT));
    }
    // Windows has no window that fades (`Platform::set_alpha`).
    (!cfg!(windows)).then(|| Leave::Fade(Fade::new(now)))
}

/// A height on its way from one to another: quick to leave, slow to arrive.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Glide {
    from: f64,
    to: f64,
    since: Instant,
    /// The height it was last given, and when it is to be given the next.
    given: f64,
    next: Instant,
}

impl Glide {
    const LASTS: std::time::Duration = std::time::Duration::from_millis(200);
    /// Between two steps, about one picture on a display: windows asked more often than that run the steps together into a jump.
    const STEP: std::time::Duration = std::time::Duration::from_millis(15);

    fn new(from: f64, to: f64, now: Instant) -> Glide {
        Glide { from, to, since: now, given: from, next: now }
    }

    /// The height at `now`, and whether it has arrived. Whole points, so an edge is never blurred.
    fn at(&self, now: Instant) -> (f64, bool) {
        let t = now.saturating_duration_since(self.since).as_secs_f64() / Self::LASTS.as_secs_f64();
        if t >= 1.0 {
            return (self.to, true);
        }
        ((self.from + (self.to - self.from) * (1.0 - (1.0 - t).powi(3))).round(), false)
    }
}

/// The person moving the window by its head.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(super) enum Drag {
    #[default]
    No,
    /// They hold it.
    Held,
    /// They let go at this time. X11 reports the move only after that, so one that arrives soon is still theirs.
    Let(Instant),
}

impl Drag {
    pub(super) fn moves(self, now: Instant) -> bool {
        match self {
            Drag::No => false,
            Drag::Held => true,
            Drag::Let(at) => now.saturating_duration_since(at) < LATE_MOVE,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum MenubarPress {
    Open,
    Close,
    /// It is on screen behind the person's work: give it the keyboard.
    Focus,
    Nothing,
}

/// How far a drag moves the window before it is torn off its icon, in points: less is a click that slipped.
const TORN: f64 = 8.0;
const LATE_MOVE: std::time::Duration = std::time::Duration::from_millis(500);
/// How long the window may show nothing while its page gets ready to unfold it, and, once the page has been told to, until it must have.
/// After that it is an ordinary window, whatever the page does.
const UNFOLD_WAIT: std::time::Duration = std::time::Duration::from_millis(1000);
const UNFOLD_PLAY: std::time::Duration = std::time::Duration::from_millis(750);
/// How long the page may take to put the window back into its icon.
const FOLD_WAIT: std::time::Duration = std::time::Duration::from_millis(500);
/// A page draws nothing while its window is hidden, so the window is not to be seen until the page says that it has drawn, or this long.
const VEIL: std::time::Duration = std::time::Duration::from_millis(250);
/// On screen, so that its page draws, and not to be seen.
const HARDLY: f64 = 0.01;
/// The longest the window waits for the person to answer the system about the microphone.
const ASKING: std::time::Duration = std::time::Duration::from_secs(60);
/// How soon after the window lost the keyboard a press is the one that took it. On Windows and Linux the press on the icon moves the
/// keyboard and its release reports the click; on X11 a system-wide key takes the keyboard for as long as it is held.
const SAME_PRESS: std::time::Duration = std::time::Duration::from_millis(400);

/// What a press on the icon or the key does. `left`: how long ago the window lost the keyboard. A window that hangs closed at that
/// moment, and the press that did it must not open it again; one that is kept only lost the keyboard, so that press closes it.
pub(super) fn menubar_press(shown: bool, kept: bool, focused: bool, left: Option<std::time::Duration>) -> MenubarPress {
    let same = left.is_some_and(|d| d < SAME_PRESS);
    match (shown, kept) {
        (true, true) if !focused && !same => MenubarPress::Focus,
        (true, _) => MenubarPress::Close,
        (false, false) if same => MenubarPress::Nothing,
        (false, _) => MenubarPress::Open,
    }
}

/// Whether the window, now at `at`, was dragged off the place Mini put it.
pub(super) fn torn(placed: Option<(f64, f64)>, at: (f64, f64)) -> bool {
    placed.is_some_and(|(x, y)| (at.0 - x).abs() > TORN || (at.1 - y).abs() > TORN)
}

/// Whether a drag goes by without saying where the window went. A Wayland compositor moves the window and tells it nothing; the page asks
/// for a drag on Linux only once the pointer has really moved, so there that ask is the drag.
pub(super) fn drag_tells_no_place(display: Display) -> bool {
    display == Display::Wayland
}

/// The point the menu bar window hangs from and the part of the screen it may use, both logical: under the icon, or in the corner the
/// system keeps its icons in, on the screen with the pointer.
fn menubar_place(target: &EventLoopWindowTarget<UserEvent>, ask: MenubarAsk) -> ((f64, f64, f64, f64), MonitorRect) {
    let icon = match ask {
        MenubarAsk::Icon(r) => Some(r),
        MenubarAsk::Key(r) => r,
    };
    let anchor = icon.map(|(x, y, w, h)| tray_logical_anchor(target, x, y, w, h));
    // Some panels report no place for the icon that was clicked.
    #[cfg(target_os = "linux")]
    let anchor = anchor.map(crate::gtk_window::tray_anchor);
    #[cfg(target_os = "macos")]
    let area = match anchor {
        Some((x, y, w, h)) => crate::macos::screen_work_area_for_point(x + w / 2.0, y + h / 2.0),
        None => crate::macos::mouse_screen_work_area(),
    };
    #[cfg(windows)]
    let area = icon
        .map(|(x, y, w, h)| (x + w / 2.0, y + h / 2.0))
        .or_else(|| target.cursor_position().ok().map(|p| (p.x, p.y)))
        .and_then(|(x, y)| crate::win::work_area_at(x, y))
        .map(|(x, y, w, h)| tray_logical_anchor(target, x, y, w, h));
    #[cfg(target_os = "linux")]
    let area = Current::work_area_at(anchor.map(|(x, y, ..)| (x, y)));
    let area = area.or_else(|| monitor_rects(target).into_iter().next()).unwrap_or((0.0, 0.0, 1440.0, 900.0));
    (anchor.unwrap_or_else(|| crate::window_state::corner_anchor(area, Os::current())), area)
}

/// The part of every screen windows may use.
pub(super) fn work_areas(target: &EventLoopWindowTarget<UserEvent>) -> Vec<MonitorRect> {
    #[cfg(target_os = "macos")]
    let areas = crate::macos::all_screen_work_areas();
    // Without the taskbar: a kept window that grows stays above it.
    #[cfg(windows)]
    let areas: Vec<MonitorRect> = target
        .available_monitors()
        .filter_map(|m| {
            let (at, size) = (m.position(), m.size());
            let (x, y, w, h) = crate::win::work_area_at(f64::from(at.x) + f64::from(size.width) / 2.0, f64::from(at.y) + f64::from(size.height) / 2.0)?;
            Some(tray_logical_anchor(target, x, y, w, h))
        })
        .collect();
    #[cfg(target_os = "linux")]
    let areas: Vec<MonitorRect> = monitor_rects(target).into_iter().filter_map(|(x, y, w, h)| Current::work_area_at(Some((x + w / 2.0, y + h / 2.0)))).collect();
    if areas.is_empty() { monitor_rects(target) } else { areas }
}

impl AuxWin {
    /// Put the window on screen with the keyboard in it. `set_visible` makes it key; a non-activating one does so without bringing Mini
    /// or its other windows forward, and hiding it leaves the app the person came from frontmost.
    fn show_with_keyboard(&self) {
        self.window.set_visible(true);
        #[cfg(target_os = "macos")]
        let keyed = self.non_activating && crate::macos::is_key_window(&self.window);
        #[cfg(not(target_os = "macos"))]
        let keyed = false;
        if !keyed {
            Current::focus_os_window(&self.window);
        }
        let _ = self.view.focus();
    }
}

impl Native {
    pub fn is_aux(&self, id: &str) -> bool {
        id == PALETTE_WINDOW || id == MENUBAR_WINDOW || id == ISLAND_WINDOW || id == LIVE_CARD_WINDOW
    }

    pub fn hide_aux(&mut self, id: &str) {
        if id == PALETTE_WINDOW {
            self.hide_palette();
        } else if id == MENUBAR_WINDOW {
            self.put_back_menubar();
        } else if id == LIVE_CARD_WINDOW {
            self.live_card_closed();
        } else if id == ISLAND_WINDOW {
            // The island has nothing to close: asked to go away, it folds back to its compact shape.
            self.set_island_expanded(false);
        }
    }

    pub fn resize_aux(&self, id: &str) {
        #[cfg(any(target_os = "macos", windows))]
        {
            let aux = match id {
                PALETTE_WINDOW => self.palette.as_ref(),
                MENUBAR_WINDOW => self.menubar.as_ref(),
                ISLAND_WINDOW => self.island.as_ref(),
                LIVE_CARD_WINDOW => self.live_card.as_ref(),
                _ => None,
            };
            if let Some(a) = aux {
                let size = a.window.inner_size().to_logical::<f64>(a.window.scale_factor());
                let _ = a.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
            }
        }
        #[cfg(target_os = "linux")]
        let _ = id;
    }

    pub(super) fn build_aux(&mut self, target: &EventLoopWindowTarget<UserEvent>, id: &str, url: String, title: &str, (w, h): (f64, f64), style: AuxStyle) -> Option<AuxWin> {
        let wb = crate::titlebar::floating_panel_builder(title, w, h);
        // A live card comes up beside the person's work, not in place of it.
        let wb = if matches!(style, AuxStyle::LiveCard(_)) { wb.with_focused(false) } else { wb };
        #[cfg(target_os = "linux")]
        let wb = tao::platform::unix::WindowBuilderExtUnix::with_skip_taskbar(wb, true);
        let window = match wb.build(target) {
            Ok(win) => Rc::new(win),
            Err(e) => {
                tracing::warn!(aux = %id, "could not create auxiliary window: {e}");
                return None;
            }
        };
        #[cfg(target_os = "macos")]
        let mut non_activating = false;
        #[cfg(not(target_os = "macos"))]
        let non_activating = false;
        #[cfg(target_os = "macos")]
        match style {
            AuxStyle::QuickEntry(corner_radius) => {
                non_activating = crate::macos::configure_quick_entry_panel(&window, corner_radius);
                // The shell's theme as the main window has it (a rebuilt palette must not fall back to the system's).
                if let Some(main) = self.windows.get(MAIN_WINDOW) {
                    crate::macos::copy_appearance(&main.window, &window);
                }
            }
            AuxStyle::LiveCard(corner_radius) => {
                non_activating = crate::macos::configure_quick_entry_panel(&window, corner_radius);
                crate::macos::keep_in_view(&window);
            }
            AuxStyle::Island => crate::macos::configure_island_panel(&window),
        }
        #[cfg(target_os = "linux")]
        crate::gtk_window::dress_panel(&window);

        let ipc_nonce = crate::ipc::new_nonce();
        let runtime_id = crate::ipc::new_runtime_id();
        // This computer's own palette, menu bar or island: known by id, with the full bridge.
        let sender = self.bridges.issue(id, None);
        let spec = ShellSpec {
            ground: None,
            window_id: id.to_string(),
            // Auxiliary windows always show the running host.
            env: None,
            url,
            setup: ShellSetup::for_binding(
                &self.environments.local,
                &scripts::WindowInit { window_id: id, pop: false, runtime_id: &runtime_id },
                self.dev_tools,
                &ipc_nonce,
                self.vibrant,
            ),
            host_url: self.environments.local.url.clone(),
            dev_tools: self.dev_tools,
            desktop_services: self.desktop_services,
            vibrant: self.vibrant,
            ipc: (self.make_ipc)(sender.clone(), Rc::downgrade(&window)),
            ipc_nonce,
            notify: self.notify.clone(),
        };
        let (view, layer) = match build_shell(&mut self.contexts, &window, spec) {
            Ok(v) => v,
            Err(e) => {
                window.set_visible(false);
                tracing::warn!(aux = %id, "could not create auxiliary shell view: {e}");
                return None;
            }
        };
        #[cfg(target_os = "macos")]
        {
            use objc2_app_kit::NSAutoresizingMaskOptions;
            let wk = view.webview();
            wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
            crate::macos::no_content_insets(&wk);
        }
        set_view_devtools(&view, self.developer_mode);
        self.bridges.install(&sender);
        self.by_tao.insert(window.id(), id.to_string());
        Some(AuxWin { view, layer, window, shown: false, idle: AuxIdle::default(), holds: false, non_activating })
    }

    /// Start a scan of the installed applications when the cached list is older than a minute (or `force`). The scan
    /// reads `/Applications` and friends on a background thread, never on the main thread, and only one runs at a time;
    /// its result comes back as [`NativeNote::SystemAppsScanned`]. Until then the cached list is what is shown.
    pub fn refresh_system_apps(&mut self, force: bool) {
        if !self.desktop_services { return; }
        use std::sync::atomic::Ordering;
        let stale = self.system_apps_scanned_at.is_none_or(|at| at.elapsed() > std::time::Duration::from_secs(60));
        if !(force || stale) || self.system_apps_scanning.swap(true, Ordering::AcqRel) {
            return;
        }
        let (scanning, notify) = (self.system_apps_scanning.clone(), self.notify.clone());
        let spawned = std::thread::Builder::new().name("mini-sysapps".into()).spawn(move || {
            let apps = crate::sysapps::scan_installed_apps();
            scanning.store(false, Ordering::Release);
            notify(NativeNote::SystemAppsScanned(apps));
        });
        if let Err(e) = spawned {
            self.system_apps_scanning.store(false, Ordering::Release);
            tracing::debug!("could not start the installed-apps scan: {e}");
        }
    }

    /// A background scan finished: keep the list and hand it to the palette and the main shell when it changed.
    pub(super) fn system_apps_scanned(&mut self, apps: Vec<crate::sysapps::SystemApp>) {
        self.system_apps_scanned_at = Some(Instant::now());
        if apps == self.system_apps {
            return;
        }
        self.system_apps = apps;
        let apps_script = scripts::system_apps_script(&json!(self.system_apps));
        if let Some(p) = &self.palette {
            let _ = p.view.evaluate_script(&apps_script);
        }
        if let Some(w) = self.windows.get(MAIN_WINDOW) {
            let _ = w.main.evaluate_script(&apps_script);
        }
    }

    /// Window `win` has the list of installed applications and asks for their pictures. They are read on a background thread
    /// and arrive a few at a time, so the list never waits for them.
    pub fn send_system_app_icons(&self, win: &str) {
        if !self.desktop_services || self.system_apps.is_empty() { return; }
        #[cfg(target_os = "linux")]
        let theme = gtk::prelude::GtkSettingsExt::gtk_icon_theme_name(&match gtk::Settings::default() { Some(s) => s, None => return }).map(|t| t.to_string());
        #[cfg(not(target_os = "linux"))]
        let theme: Option<String> = None;
        let paths: Vec<String> = self.system_apps.iter().map(|a| a.path.clone()).collect();
        let (win, notify) = (win.to_string(), self.notify.clone());
        let spawned = std::thread::Builder::new().name("mini-sysapp-icons".into()).spawn(move || {
            crate::sysapp_icons::read_all(&paths, theme.as_deref(), |icons| notify(NativeNote::SystemAppIcons { win: win.clone(), icons }));
        });
        if let Err(e) = spawned {
            tracing::debug!("could not start reading the pictures of installed apps: {e}");
        }
    }

    pub(super) fn system_app_icons_read(&self, win: &str, icons: &[(String, crate::sysapp_icons::Icon)]) {
        let script = scripts::system_app_icons_script(&crate::sysapp_icons::as_json(icons));
        if win == PALETTE_WINDOW {
            if let Some(p) = &self.palette {
                let _ = p.view.evaluate_script(&script);
            }
        } else {
            self.run_in_shell_of(win, &script);
        }
    }

    pub fn push_palette_state(&mut self) {
        // The cached list goes out now; a stale one is rescanned in the background and pushed again when it changes.
        self.refresh_system_apps(false);
        let cb_json = if self.locked { json!([]) } else { json!(self.clipboard.list()) };
        let cb_script = scripts::clipboard_history_script(&cb_json);
        let apps_script = scripts::system_apps_script(&json!(self.system_apps));
        if let Some(p) = &self.palette {
            let _ = p.view.evaluate_script(&scripts::palette_shown_script(p.shown, self.locked));
            let _ = p.view.evaluate_script(&cb_script);
            let _ = p.view.evaluate_script(&apps_script);
        }
        self.send_clipboard_history(&cb_script);
        if let Some(w) = self.windows.get(MAIN_WINDOW) {
            let _ = w.main.evaluate_script(&apps_script);
        }
    }

    /// Run a clipboard-history script in every window allowed to see the person's clipboard
    /// ([`clipboard_history_windows`]): never in one bound to another computer.
    pub(super) fn send_clipboard_history(&self, script: &str) {
        let ids = clipboard_history_windows(self.windows.iter().map(|(id, w)| (id.as_str(), w.binding.env.as_ref())));
        for id in ids {
            if let Some(w) = self.windows.get(id) {
                let _ = w.main.evaluate_script(script);
            }
        }
    }

    pub fn push_menubar_state(&mut self) {
        if let Some((_, by)) = self.menubar_state.unfold.as_mut() {
            *by = Instant::now() + UNFOLD_PLAY;
        }
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&self.menubar_shown(m.shown));
            let _ = m.view.evaluate_script(&scripts::menubar_pictures_script(self.pictures_offered()));
            match self.glance.latest() {
                Some(model) => {
                    let _ = m.view.evaluate_script(&scripts::glance_script(model));
                }
                // Nothing to show yet (the popover came up before the main shell published): ask for it.
                None => self.run_in_shell(&scripts::glance_watch_script(m.shown, true)),
            }
        }
    }

    /// The main shell published a new glance model: keep it and hand it to every presenter that exists.
    /// False when the model is refused (crate::glance), and the presenters keep what they had.
    pub fn accept_glance(&mut self, model: Value) -> bool {
        if !self.glance.accept(model) {
            return false;
        }
        if let Some(model) = self.glance.latest() {
            let script = scripts::glance_script(model);
            for presenter in [&self.menubar, &self.island].into_iter().flatten() {
                let _ = presenter.view.evaluate_script(&script);
            }
        }
        true
    }

    /// What the tray icon carries for the latest glance model.
    pub fn glance_mark(&self) -> crate::glance::TrayMark {
        self.glance.mark()
    }

    /// Whether the latest glance model says something is at work, for the tray icon's face.
    pub fn glance_working(&self) -> bool {
        self.glance.working()
    }

    /// Whether `win` is a window that presents the glance model and may ask the main shell to act on it.
    pub fn is_glance_presenter(&self, win: &str) -> bool {
        win == MENUBAR_WINDOW || win == ISLAND_WINDOW
    }

    /// Run a script in a glance presenter's page; nothing happens when that presenter does not exist.
    pub fn run_in_glance_presenter(&self, win: &str, script: &str) {
        let presenter = match win {
            MENUBAR_WINDOW => self.menubar.as_ref(),
            ISLAND_WINDOW => self.island.as_ref(),
            _ => None,
        };
        if let Some(p) = presenter {
            let _ = p.view.evaluate_script(script);
        }
    }

    /// The island page mounted: tell it its shape (what was said before it was there is lost), then give it the latest glance
    /// model (or ask the main shell for one).
    pub fn push_island_state(&mut self) {
        self.place_island();
        let Some(i) = &self.island else { return };
        match self.glance.latest() {
            Some(model) => {
                let _ = i.view.evaluate_script(&scripts::glance_script(model));
            }
            None => self.run_in_shell(&scripts::glance_watch_script(self.menubar.as_ref().is_some_and(|m| m.shown), true)),
        }
    }

    /// The island page asked for its expanded card or its compact shape.
    pub fn set_island_expanded(&mut self, expanded: bool) {
        if self.island_expanded != expanded {
            self.island_expanded = expanded;
            self.place_island();
        }
    }

    /// Bring the island in line with the setting and with what there is to show: create its window when the setting
    /// turns on, destroy it when it turns off, and in between show, hide and place it. Cheap enough to call on every
    /// glance model, snapshot and main-window move. Only macOS draws an island; elsewhere this does nothing.
    pub fn sync_island(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        if !Os::current().is_mac() || !self.island_on {
            if let Some(i) = self.island.take() {
                self.by_tao.remove(&i.window.id());
                i.window.set_visible(false);
            }
            self.island_expanded = false;
            return;
        }
        if self.island.is_none() {
            let url = crate::ipc::island_url(&self.environments.local.url);
            self.island = self.build_aux(target, ISLAND_WINDOW, url, "Mini Island", (crate::island::PILL_W, crate::island::PILL_H), AuxStyle::Island);
        }
        let fullscreen = self.windows.get(MAIN_WINDOW).is_some_and(|w| is_full_screen(&w.window));
        let presenting = self.glance.latest().and_then(|m| m.get("audience")).and_then(Value::as_str) == Some("presenting");
        let show = crate::island::should_show(true, &self.glance.counts(), fullscreen, presenting);
        if !show {
            self.island_expanded = false;
        }
        if show {
            self.place_island();
        }
        if let Some(i) = self.island.as_mut() {
            if i.shown != show {
                i.shown = show;
                if show {
                    #[cfg(target_os = "macos")]
                    crate::macos::show_without_focus(&i.window);
                } else {
                    i.window.set_visible(false);
                }
            }
        }
    }

    /// Move and size the island window to its compact or expanded rectangle on the screen that has the notch.
    pub(super) fn place_island(&mut self) {
        #[cfg(target_os = "macos")]
        if let (Some(i), Some(screen)) = (self.island.as_ref(), crate::macos::island_screen()) {
            let g = crate::island::geometry(&screen);
            let r = if self.island_expanded { g.expanded } else { g.compact };
            // In one step and before it is shown: tao's own size and position calls are queued, so the page was laid out
            // against the old window and the first show came up where the window was made, in the middle of the screen.
            crate::macos::place_window(&i.window, r);
            let _ = i.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: r.w, h: r.h }.to_rect());
            let _ = i.view.evaluate_script(&scripts::island_shape_script(g.has_notch, screen.safe_top, g.compact.w, self.island_expanded));
        }
    }

    /// Whether the floating palette is on screen.
    pub fn palette_shown(&self) -> bool {
        self.palette.as_ref().is_some_and(|p| p.shown)
    }

    /// The app window (the main window or a pop-out, never the palette or another aux window) that has the keyboard now,
    /// if any: Mini is frontmost and one of its windows is key.
    pub fn key_app_window(&self) -> Option<String> {
        self.windows.iter().find(|(_, w)| w.window.is_focused()).map(|(id, _)| id.clone())
    }

    /// Wayland: the Mini window a panel is shown over, which is the only way to say where it goes. Only the one with the
    /// keyboard: with another app in front, a parent would bring Mini's window forward with the panel.
    #[cfg(target_os = "linux")]
    fn panel_parent(&self) -> Option<Rc<Window>> {
        if Current::places_windows() {
            return None;
        }
        self.key_app_window().and_then(|id| self.window_rc(&id))
    }

    pub fn toggle_palette(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        if self.palette.as_ref().is_some_and(|p| p.shown) {
            self.hide_palette();
            return;
        }
        self.hide_menubar();
        if self.palette.is_none() {
            let url = crate::ipc::palette_url(&self.environments.local.url);
            self.palette = self.build_aux(target, PALETTE_WINDOW, url, "Mini Command Palette", (PALETTE_W, PALETTE_H), AuxStyle::QuickEntry(14.0));
        }
        // What was copied since the last poll is in the history the palette shows (the stale apps rescan in
        // `push_palette_state`, off the main thread).
        self.poll_clipboard_now();
        let monitor = {
            #[cfg(target_os = "macos")]
            {
                crate::macos::mouse_screen_work_area()
            }
            #[cfg(target_os = "linux")]
            {
                crate::gtk_window::pointer_work_area()
            }
            #[cfg(windows)]
            {
                None
            }
        }
        .or_else(|| monitor_rects(target).into_iter().next())
        .unwrap_or((0.0, 0.0, 1440.0, 900.0));
        let (x, y, w, h) = crate::window_state::palette_rect(monitor, PALETTE_W, PALETTE_H);

        #[cfg(target_os = "linux")]
        if let Some(p) = &self.palette {
            crate::gtk_window::set_panel_parent(&p.window, self.panel_parent().as_deref());
        }
        if let Some(p) = self.palette.as_mut() {
            p.window.set_inner_size(LogicalSize::new(w, h));
            p.window.set_outer_position(LogicalPosition::new(x, y));
            #[cfg(any(target_os = "macos", windows))]
            let _ = p.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
            p.show_with_keyboard();
            p.shown = true;
            p.idle.shown();
        }
        self.push_palette_state();
    }

    pub fn hide_palette(&mut self) {
        if let Some(p) = self.palette.as_mut() {
            if p.shown {
                p.shown = false;
                if RELEASE_HIDDEN_AUX {
                    p.idle.hidden(Instant::now(), self.pressure);
                }
                p.window.set_visible(false);
                let _ = p.view.evaluate_script(&scripts::palette_shown_script(false, self.locked));
            }
        }
    }

    /// Open the menu bar window, or close it when it is open: a click on the icon, its system-wide key, or the shell's command. Whether
    /// it came out of its icon.
    pub fn toggle_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, ask: MenubarAsk) -> bool {
        let left = self.menubar_state.left.take().map(|at| at.elapsed());
        let (shown, focused) = self.menubar.as_ref().map_or((false, false), |m| (m.shown, m.window.is_focused()));
        match menubar_press(shown, self.menubar_state.kept, focused, left) {
            // A kept window closes for now and comes back where it was; its own close button puts it back on the icon.
            MenubarPress::Close => self.close_menubar(!self.menubar_state.kept),
            MenubarPress::Focus => {
                if let Some(m) = &self.menubar {
                    // A Wayland window cannot come forward by itself, but one that is shown anew opens on top.
                    if Current::display() == Display::Wayland {
                        m.window.set_visible(false);
                    }
                    m.show_with_keyboard();
                }
            }
            MenubarPress::Nothing => {}
            MenubarPress::Open => {
                self.open_menubar(target, ask);
                return !self.menubar_state.kept;
            }
        }
        false
    }

    /// The switch and the motion setting of the lab that unfolds the window from its icon (`labs.unfold`).
    pub fn set_unfold(&mut self, pref: crate::unfold_dock::Pref) {
        self.unfold = pref;
    }

    /// The message that tells the window's page how things stand.
    fn menubar_shown(&self, shown: bool) -> String {
        let state = &self.menubar_state;
        scripts::menubar_shown_script(shown, state.kept, &self.last_snapshot, state.unfold.filter(|_| shown).map(|(from, _)| from))
    }

    /// The window has unfolded (its page says so, or it has had its time), or will not: it looks like any other from here on.
    pub fn menubar_unfolded(&mut self) {
        self.unveil_menubar();
        if self.menubar_state.unfold.take().is_some() {
            self.menubar_panel(true);
        }
    }

    /// Show or take away what macOS draws under the page. The other systems draw nothing there.
    fn menubar_panel(&mut self, on: bool) {
        self.menubar_state.bare = !on;
        #[cfg(target_os = "macos")]
        if let Some(m) = &self.menubar {
            crate::macos::show_panel(&m.window, on);
        }
    }

    /// On its way back into the icon the glass covers the window: from here on the page draws all there is to see.
    pub fn menubar_folding(&mut self) {
        if matches!(self.menubar_state.leaving, Some(Leave::Fold(_))) {
            self.menubar_panel(false);
        }
    }

    /// It is back in its icon. A word that comes after the person opened it again says nothing.
    pub fn menubar_folded(&mut self) {
        if matches!(self.menubar_state.leaving, Some(Leave::Fold(_))) {
            self.menubar_gone();
        }
    }

    /// Its page has drawn the first frames of the opening.
    pub fn unveil_menubar(&mut self) {
        if self.menubar_state.veiled.take().is_some() {
            if let Some(m) = &self.menubar {
                Current::set_alpha(&m.window, 1.0);
            }
        }
    }

    /// Keep the window's opening and its closing going. Says when the event loop has to come back for it.
    pub fn tick_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, now: Instant) -> Option<Instant> {
        if self.menubar_state.veiled.is_some_and(|t| t <= now) {
            self.unveil_menubar();
        }
        if self.menubar_state.unfold.is_some_and(|(_, by)| by <= now) {
            self.menubar_unfolded();
        }
        if let Some(mut enter) = self.menubar_state.entering.filter(|e| e.next <= now) {
            let (alpha, done) = enter.at(now);
            if let Some(m) = &self.menubar {
                Current::set_alpha(&m.window, alpha.max(HARDLY));
            }
            enter.next = now + Glide::STEP;
            self.menubar_state.entering = (!done).then_some(enter);
            if !done {
                wake_by(enter.next);
            }
        }
        if let Some(leaving) = self.menubar_state.leaving.filter(|l| l.next() <= now) {
            match leaving {
                Leave::Fade(mut f) if f.at(now).is_some() => {
                    if let (Some(m), Some(alpha)) = (&self.menubar, f.at(now)) {
                        Current::set_alpha(&m.window, alpha.max(HARDLY));
                    }
                    f.next = now + Glide::STEP;
                    self.menubar_state.leaving = Some(Leave::Fade(f));
                    wake_by(f.next);
                }
                _ => self.menubar_gone(),
            }
        }
        if let Some(mut glide) = self.menubar_state.height.filter(|g| g.next <= now) {
            let (height, there) = glide.at(now);
            if height != glide.given {
                self.fit_menubar(target, height);
            }
            (glide.given, glide.next) = (height, now + Glide::STEP);
            self.menubar_state.height = (!there).then_some(glide);
        }
        let step = self.menubar_state.height.map(|g| g.next);
        [
            self.menubar_state.veiled,
            self.menubar_state.unfold.map(|(_, by)| by),
            self.menubar_state.entering.map(|e| e.next),
            self.menubar_state.leaving.map(Leave::next),
            step,
        ]
        .into_iter()
        .flatten()
        .min()
    }

    fn open_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, ask: MenubarAsk) {
        self.hide_palette();
        // Opened again while it leaves: it turns round where it is. A page that fades was not told that it closes, so it has nothing to play.
        let back = self.menubar_state.leaving.take();
        let drawn = self.menubar.is_some();
        if !drawn {
            let url = crate::ipc::menubar_url(&self.environments.local.url);
            // Like the palette, it takes the keyboard without bringing Mini forward, so closing it leaves the person in the app they were in.
            self.menubar = self.build_aux(target, MENUBAR_WINDOW, url, "Mini", (MENUBAR_W, self.menubar_h), AuxStyle::QuickEntry(12.0));
        }
        let kept = self.menubar_state.placed.filter(|_| self.menubar_state.kept).and_then(|at| crate::window_state::kept_rect(at, (MENUBAR_W, self.menubar_h), &work_areas(target)));
        self.menubar_state.kept = kept.is_some();
        let mut from = None;
        let rect = kept.unwrap_or_else(|| {
            let (anchor, work_area) = menubar_place(target, ask);
            self.menubar_state.at = Some((anchor, work_area));
            let rect = crate::window_state::popover_rect(anchor, work_area, MENUBAR_W, self.menubar_h);
            from = Some(crate::window_state::popover_origin(anchor, rect));
            rect
        });
        let now = Instant::now();
        let from = from.filter(|_| !matches!(back, Some(Leave::Fade(_))));
        self.menubar_state.unfold = from.filter(|_| crate::platform::may_move(self.unfold)).map(|from| (from, now + UNFOLD_WAIT));
        self.menubar_state.veiled = self.menubar_state.unfold.filter(|_| drawn && back.is_none()).map(|_| now + VEIL);
        let smooth_open = !cfg!(windows) && self.menubar_state.unfold.is_none() && crate::platform::may_move(crate::unfold_dock::Pref { on: true, ..self.unfold });
        self.menubar_state.entering = if smooth_open {
            let (start_alpha, wait) = match back {
                Some(Leave::Fade(f)) => (f.at(now).unwrap_or(HARDLY).max(HARDLY), false),
                _ => (HARDLY, drawn),
            };
            let enter = FadeIn::new(now, start_alpha, wait);
            wake_by(enter.next);
            Some(enter)
        } else {
            None
        };
        if self.menubar_state.unfold.is_some() {
            // Turning round, it still has its panel until its page has covered it.
            if back.is_none() {
                self.menubar_panel(false);
            }
        } else if self.menubar_state.bare {
            self.menubar_panel(true);
        }
        self.show_menubar(rect);
    }

    /// Put the window on screen here, with the keyboard in it.
    fn show_menubar(&mut self, (x, y, w, h): (f64, f64, f64, f64)) {
        self.menubar_state.placed = Some((x, y));
        self.menubar_state.drag = Drag::No;
        let shown = self.menubar_shown(true);
        if let Some(m) = &self.menubar {
            let _ = m.window.set_ignore_cursor_events(false);
            let alpha = if self.menubar_state.veiled.is_some() {
                HARDLY
            } else if let Some(enter) = self.menubar_state.entering {
                enter.from.max(HARDLY)
            } else {
                1.0
            };
            Current::set_alpha(&m.window, alpha);
        }

        #[cfg(target_os = "linux")]
        if let Some(m) = &self.menubar {
            crate::gtk_window::set_panel_parent(&m.window, self.panel_parent().as_deref());
        }
        if let Some(m) = self.menubar.as_mut() {
            // Move and size in one AppKit call on macOS so no frame shows the window at its old size or place.
            #[cfg(target_os = "macos")]
            crate::macos::place_window(&m.window, crate::magnet::Rect { x, y, w, h });
            #[cfg(not(target_os = "macos"))]
            {
                m.window.set_inner_size(LogicalSize::new(w, h));
                m.window.set_outer_position(LogicalPosition::new(x, y));
            }
            #[cfg(any(target_os = "macos", windows))]
            let _ = m.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
            m.show_with_keyboard();
            m.shown = true;
            m.idle.shown();
            let _ = m.view.evaluate_script(&shown);
            if let Some(model) = self.glance.latest() {
                let _ = m.view.evaluate_script(&scripts::glance_script(model));
            }
            // The main shell watches the widgets placed in the menu bar only while the popover is on screen.
            self.run_in_shell(&scripts::glance_watch_script(true, self.glance.latest().is_none()));
        }
    }

    /// Where the window belongs now, `height` high: where the person keeps it, or hanging from its icon.
    fn menubar_rect(&self, target: &EventLoopWindowTarget<UserEvent>, height: f64) -> Option<(f64, f64, f64, f64)> {
        let state = &self.menubar_state;
        if state.kept {
            state.placed.and_then(|at| crate::window_state::kept_rect(at, (MENUBAR_W, height), &work_areas(target)))
        } else {
            state.at.map(|(anchor, work_area)| crate::window_state::popover_rect(anchor, work_area, MENUBAR_W, height))
        }
    }

    /// Which pictures of the screen the menu bar window's box may ask for now.
    pub fn pictures_offered(&self) -> &'static [crate::screen_picture::Want] {
        crate::screen_picture::offered(self.picture_lab)
    }

    /// The switch in Labs moved, or the main window says how it stands: the box offers what goes with it at once.
    pub fn set_picture_lab(&mut self, on: bool) {
        self.picture_lab = on;
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&scripts::menubar_pictures_script(self.pictures_offered()));
        }
    }

    /// Take the window off the screen, a kept one too, for a picture of the screen (crate::screen_picture) or the file dialog
    /// (crate::menubar_files), without letting go of its page. The screen it is on, or none when Mini is locked or one of them is going.
    pub fn step_aside(&mut self, target: &EventLoopWindowTarget<UserEvent>) -> Option<crate::screen_picture::Screen> {
        if self.aside || self.locked {
            return None;
        }
        self.aside = true;
        self.close_menubar(false);
        if let Some(m) = self.menubar.as_mut() {
            m.idle.shown();
        }
        let screens = monitor_rects(target);
        let at = self.menubar_state.placed.map(|(x, y)| (x + MENUBAR_W / 2.0, y + self.menubar_h / 2.0));
        let on = |&&(x, y, w, h): &&MonitorRect| at.is_some_and(|(ax, ay)| ax >= x && ax < x + w && ay >= y && ay < y + h);
        Some(screens.iter().find(on).or(screens.first()).copied().unwrap_or((0.0, 0.0, 1440.0, 900.0)))
    }

    /// The picture is taken, or there is none.
    pub fn picture_taken(&mut self, target: &EventLoopWindowTarget<UserEvent>, want: crate::screen_picture::Want, outcome: &crate::screen_picture::Outcome) {
        if self.come_back(target) {
            self.answer_picture(want, outcome);
        }
    }

    /// The file dialog closed (the first answer), or the next file is read. Files of a dialog that a lock cut short are dropped.
    pub fn files_picked(&mut self, target: &EventLoopWindowTarget<UserEvent>, answer: &Value) {
        if answer.get("count").is_none() || self.come_back(target) {
            self.tell_files(answer);
        }
    }

    pub(super) fn tell_files(&self, answer: &Value) {
        if let Some(m) = self.menubar.as_ref().filter(|_| !self.locked) {
            let _ = m.view.evaluate_script(&scripts::menubar_files_script(answer));
        }
    }

    /// The window comes back where it was. False when Mini locked meanwhile: it stays away, and what it stepped aside for is dropped.
    fn come_back(&mut self, target: &EventLoopWindowTarget<UserEvent>) -> bool {
        self.aside = false;
        if self.locked {
            if let Some(m) = self.menubar.as_mut().filter(|m| !m.shown && RELEASE_HIDDEN_AUX) {
                m.idle.hidden(Instant::now(), self.pressure);
            }
            return false;
        }
        if self.menubar.as_ref().is_some_and(|m| !m.shown) {
            if let Some(rect) = self.menubar_rect(target, self.menubar_h) {
                self.show_menubar(rect);
            }
        }
        true
    }

    pub fn answer_picture(&self, want: crate::screen_picture::Want, outcome: &crate::screen_picture::Outcome) {
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&scripts::menubar_picture_script(&crate::screen_picture::answer(want, outcome)));
        }
    }

    /// Fit the popover to its content. Hanging, it stays on the tray icon, so with a tray at the bottom of the screen it grows upwards;
    /// kept, its top stays where the person put it for as long as the screen has room.
    pub fn size_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, height: f64) {
        let h = height.clamp(MENUBAR_MIN_H, MENUBAR_MAX_H).round();
        if h == self.menubar_h {
            return;
        }
        self.menubar_moved();
        let now = Instant::now();
        let state = &self.menubar_state;
        let was = state.height.map_or(self.menubar_h, |g| g.at(now).0);
        // While it unfolds it takes its size at once: the page fits the opening to it.
        // Not on Linux: while its window shrinks, WebKitGTK draws the page's last picture on the window's lower edge, with the top cut off.
        let glides = !cfg!(target_os = "linux") && state.unfold.is_none() && state.veiled.is_none() && state.drag == Drag::No && self.menubar.as_ref().is_some_and(|m| m.shown) && crate::platform::may_move(self.unfold);
        self.menubar_h = h;
        self.menubar_state.height = glides.then(|| Glide::new(was, h, now));
        if !glides {
            self.fit_menubar(target, h);
        }
    }

    /// Give the open window this height where it is.
    fn fit_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, height: f64) {
        let Some((x, y, w, h)) = self.menubar_rect(target, height) else { return };
        let Some(m) = self.menubar.as_ref().filter(|m| m.shown) else { return };
        self.menubar_state.placed = Some((x, y));
        // In one AppKit frame update on macOS so position and height never fight across two queued Tao calls.
        #[cfg(target_os = "macos")]
        crate::macos::place_window(&m.window, crate::magnet::Rect { x, y, w, h });
        #[cfg(not(target_os = "macos"))]
        {
            m.window.set_inner_size(LogicalSize::new(w, h));
            m.window.set_outer_position(LogicalPosition::new(x, y));
        }
        #[cfg(any(target_os = "macos", windows))]
        let _ = m.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
    }

    /// The height it is on the way to, now.
    fn settle_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        if self.menubar_state.height.take().is_some() {
            self.fit_menubar(target, self.menubar_h);
        }
    }

    /// The person pressed the window's head: moved from there, it is torn off.
    pub fn drag_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>) {
        self.settle_menubar(target);
        if self.menubar.as_ref().is_some_and(|m| m.shown) {
            self.menubar_state.drag = Drag::Held;
            if !self.menubar_state.kept && drag_tells_no_place(Current::display()) {
                self.keep_menubar();
            }
        }
    }

    /// The window moved. A drag off its place keeps it open; once kept, the place it is at is the one it comes back to.
    pub fn menubar_moved(&mut self) {
        let Some(m) = self.menubar.as_ref().filter(|m| m.shown) else { return };
        let Ok(at) = m.window.outer_position().map(|p| p.to_logical::<f64>(m.window.scale_factor())) else { return };
        let at = (at.x, at.y);
        if self.menubar_state.kept {
            self.menubar_state.placed = Some(at);
        } else if self.menubar_state.drag.moves(Instant::now()) && torn(self.menubar_state.placed, at) {
            self.menubar_state.placed = Some(at);
            self.keep_menubar();
        }
    }

    /// The window took the keyboard. X11 window managers take it for a drag and give it back at the end, so the drag is over.
    pub fn menubar_focused(&mut self) {
        if self.menubar_state.drag == Drag::Held {
            self.menubar_state.drag = Drag::Let(Instant::now());
        }
        // The main shell reads the rows (the next event, my tasks) afresh each time the window opens. A kept one stays open for hours, so
        // coming back to it counts as opening it.
        if std::mem::take(&mut self.menubar_state.away) && self.menubar.as_ref().is_some_and(|m| m.shown) {
            self.run_in_shell(&scripts::glance_watch_script(false, false));
            self.run_in_shell(&scripts::glance_watch_script(true, false));
        }
    }

    /// Something waits in the window's box that only its page has (a picture, copied text), or no longer does.
    pub fn hold_menubar(&mut self, on: bool) {
        if let Some(m) = self.menubar.as_mut() {
            m.holds = on;
        }
    }

    /// The window asked for the microphone, or has its answer. The system's question takes the keyboard, and the person who answers it is
    /// still in this window: it stays, and has the keyboard again after.
    pub fn menubar_asking(&mut self, on: bool) {
        self.menubar_state.asking = on.then(|| Instant::now() + ASKING);
        if std::mem::take(&mut self.menubar_state.asked_away) && !on {
            if let Some(m) = self.menubar.as_ref().filter(|m| m.shown && !m.window.is_focused()) {
                m.show_with_keyboard();
            }
        }
    }

    /// Keep the window open where it is until the person closes it.
    pub fn keep_menubar(&mut self) {
        let Some(m) = self.menubar.as_ref().filter(|m| m.shown) else { return };
        self.menubar_state.kept = true;
        let _ = m.view.evaluate_script(&self.menubar_shown(true));
    }

    /// The window lost the keyboard: it closes, unless it is kept or a drag took the keyboard.
    pub(super) fn menubar_blurred(&mut self) {
        if self.menubar_state.asking.is_some_and(|until| Instant::now() < until) {
            self.menubar_state.asked_away = true;
            return;
        }
        if self.menubar.as_ref().is_some_and(|m| m.shown) {
            self.menubar_state.left = Some(Instant::now());
            self.menubar_state.away = self.menubar_state.kept && self.menubar_state.drag != Drag::Held;
            if self.menubar_state.away {
                self.run_in_shell(&scripts::glance_watch_left_script());
            }
        }
        // macOS and Windows leave the keyboard where it is during a drag, so there a blur is always the person going elsewhere.
        if !(Os::current().is_linux() && self.menubar_state.drag == Drag::Held) {
            self.hide_menubar();
        }
    }

    /// The person closed the window: it goes back to its icon, to open there next time.
    pub fn put_back_menubar(&mut self) {
        let hangs = !std::mem::take(&mut self.menubar_state.kept);
        self.close_menubar(hangs);
    }

    /// Get the window out of the way because the person went somewhere else. One they keep open stays.
    pub fn hide_menubar(&mut self) {
        if !self.menubar_state.kept {
            self.close_menubar(true);
        }
    }

    /// Close the window. `hangs`: from its icon, so that is where it goes; one the person put somewhere else does not.
    fn close_menubar(&mut self, hangs: bool) {
        self.menubar_state.drag = Drag::No;
        self.menubar_state.away = false;
        self.menubar_state.asking = None;
        self.menubar_state.asked_away = false;
        self.menubar_state.height = None;
        self.menubar_state.entering = None;
        let Some(m) = self.menubar.as_mut().filter(|m| m.shown) else { return };
        m.shown = false;
        // Not seen yet, there is nothing to take away softly.
        let at_once = self.locked || self.aside || self.menubar_state.veiled.is_some() || Current::saves_power();
        let from = self.menubar_state.at.map(|(anchor, work_area)| crate::window_state::popover_origin(anchor, crate::window_state::popover_rect(anchor, work_area, MENUBAR_W, self.menubar_h)));
        self.menubar_state.leaving = leave(self.unfold, Current::reduces_motion(), at_once, hangs && from.is_some(), Instant::now());
        if self.menubar_state.leaving.is_none() {
            self.menubar_gone();
            return;
        }
        if let Some(leaving) = self.menubar_state.leaving {
            wake_by(leaving.next());
        }
        // What is under it is the person's again; the keyboard goes back as the window goes.
        let _ = m.window.set_ignore_cursor_events(true);
        if matches!(self.menubar_state.leaving, Some(Leave::Fold(_))) {
            // Its opening may still be under way: the page turns it round, and the window is not given its panel for that.
            self.menubar_state.unfold = None;
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(false, self.menubar_state.kept, &self.last_snapshot, from));
        }
    }

    /// The window is closed and nothing of it is to be seen any more: off the screen with it.
    fn menubar_gone(&mut self) {
        let told = matches!(self.menubar_state.leaving.take(), Some(Leave::Fold(_)));
        self.menubar_state.entering = None;
        let hidden = self.menubar_shown(false);
        if let Some(m) = self.menubar.as_mut() {
            if RELEASE_HIDDEN_AUX {
                m.idle.hidden(Instant::now(), self.pressure);
            }
            m.window.set_visible(false);
            let _ = m.window.set_ignore_cursor_events(false);
            if !told {
                let _ = m.view.evaluate_script(&hidden);
            }
        }
        self.menubar_unfolded();
        if self.menubar_state.bare {
            self.menubar_panel(true);
        }
        if let Some(m) = &self.menubar {
            // Now, not when it opens: a compositor may show a window's first frame before it hears how faint it is.
            let pre_veil = !cfg!(windows) && crate::platform::may_move(crate::unfold_dock::Pref { on: true, ..self.unfold });
            Current::set_alpha(&m.window, if pre_veil { HARDLY } else { 1.0 });
        }
        self.run_in_shell(&scripts::glance_watch_script(false, false));
    }

    pub fn sync_background_snapshot(&mut self, snap: &mini_host::background::Snapshot) {
        self.island_on = self.desktop_services && snap.prefs.island;
        let locked = snap.glance.locked;
        self.locked = locked;
        if locked {
            // What a page says is not for whoever finds the computer; the shell opens the card again once Mini is unlocked.
            self.close_live_card();
        }
        self.last_snapshot = if locked {
            json!({
                "locked": true,
                "services": 0,
                "routines": 0,
                "pendingApprovals": 0,
                "pausedUntil": Value::Null,
                "keepRunning": snap.prefs.keep_running,
            })
        } else {
            json!({
                "locked": false,
                "services": snap.glance.services,
                "routines": snap.glance.routines,
                "pendingApprovals": snap.glance.pending_approvals,
                "pausedUntil": snap.glance.paused_until,
                "keepRunning": snap.prefs.keep_running,
            })
        };
        if locked {
            self.clipboard.clear();
            let empty_cb = scripts::clipboard_history_script(&json!([]));
            if let Some(p) = &self.palette {
                let _ = p.view.evaluate_script(&scripts::palette_shown_script(p.shown, true));
                let _ = p.view.evaluate_script(&empty_cb);
            }
            self.send_clipboard_history(&empty_cb);
        } else if let Some(p) = &self.palette {
            if p.shown {
                let _ = p.view.evaluate_script(&scripts::palette_shown_script(true, false));
            }
        }
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&self.menubar_shown(m.shown));
        }
    }

    /// The Dock badge for the latest glance model.
    pub fn glance_badge(&self) -> Option<String> {
        self.glance.badge()
    }

    pub fn clear_clipboard(&mut self) {
        self.clipboard.clear();
        #[cfg(target_os = "macos")]
        if self.desktop_services { crate::macos::clear_pasteboard(); }
        let empty_cb = scripts::clipboard_history_script(&json!([]));
        if let Some(p) = &self.palette {
            let _ = p.view.evaluate_script(&empty_cb);
        }
        self.send_clipboard_history(&empty_cb);
    }

    /// Whether the clipboard is worth watching now: macOS, unlocked, and the palette shown or Mini the active app with a
    /// window on screen. A hidden, minimized, covered or background Mini does not wake the main thread for it; it looks
    /// at once when the app becomes active ([`Native::poll_clipboard_now`]) or a window shows.
    pub(super) fn clipboard_watched(&self) -> bool {
        if !self.desktop_services { return false; }
        clipboard_watch_needed(
            Os::current().is_mac() && !self.locked,
            self.palette.as_ref().is_some_and(|p| p.shown),
            Current::app_active(),
            self.windows.values().any(|w| on_screen(&w.window)),
        )
    }

    /// Look at the clipboard now (the palette opens, a window gets the keyboard) and restart the poll interval.
    pub fn poll_clipboard_now(&mut self) {
        self.poll_clipboard();
        self.next_clipboard_poll = self.clipboard_watched().then(|| Instant::now() + CLIPBOARD_POLL);
    }

    /// Poll the clipboard when due and say when it is due next (`None`: not watched, nothing to wake up for). A window
    /// that just came on screen polls at once: something may have been copied while Mini was hidden.
    pub fn tick_clipboard(&mut self, now: Instant) -> Option<Instant> {
        if !self.clipboard_watched() {
            self.next_clipboard_poll = None;
            return None;
        }
        if self.next_clipboard_poll.is_none_or(|t| t <= now) {
            self.poll_clipboard();
            self.next_clipboard_poll = Some(now + CLIPBOARD_POLL);
        }
        self.next_clipboard_poll
    }

    pub(super) fn poll_clipboard(&mut self) {
        if !self.desktop_services || self.locked {
            return;
        }
        #[cfg(target_os = "macos")]
        {
            let cc = crate::macos::pasteboard_change_count();
            if self.clipboard.observe_change(cc) {
                // A password manager's copy is never read, so its text is not held anywhere.
                if crate::clipboard::is_sensitive_pasteboard(&crate::macos::pasteboard_types()) {
                    return;
                }
                if let Some(text) = crate::macos::pasteboard_text() {
                    let now_ms = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    if self.clipboard.push(text, now_ms) {
                        if let Some(p) = &self.palette {
                            if p.shown {
                                let _ = p.view.evaluate_script(&scripts::clipboard_history_script(&json!(self.clipboard.list())));
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn a_new_height_is_reached_in_small_steps_that_only_go_there() {
        let t0 = Instant::now();
        for (from, to) in [(480.0, 700.0), (700.0, 240.0)] {
            let glide = Glide::new(from, to, t0);
            let (mut last, mut largest) = (from, 0.0f64);
            for ms in (0..=208).step_by(8) {
                let (h, there) = glide.at(t0 + Duration::from_millis(ms));
                assert!((h - last) * (to - from) >= 0.0, "never back: {last} then {h}");
                assert_eq!(h, h.round());
                assert_eq!(there, ms >= 200);
                largest = largest.max((h - last).abs());
                last = h;
            }
            assert_eq!(last, to);
            assert!(largest < (to - from).abs() / 6.0, "{largest} at once");
        }
    }
}
