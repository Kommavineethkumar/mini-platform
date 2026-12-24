//! Floating palette, menu bar and island windows, including their clipboard lifecycle.
use super::*;

/// What asked for the menu bar window. The rectangles are the icon's, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MenubarAsk {
    /// A click on the icon.
    Icon((f64, f64, f64, f64)),
    /// Its key or a command; `None` when there is no icon or the system does not say where it is.
    Key(Option<(f64, f64, f64, f64)>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum MenubarPress {
    Open,
    Close,
    Nothing,
}

/// How soon after the window lost the keyboard a press is the one that took it. On Windows and Linux the press on the icon moves the
/// keyboard and its release reports the click; on X11 a system-wide key takes the keyboard for as long as it is held.
const SAME_PRESS: std::time::Duration = std::time::Duration::from_millis(400);

/// What a press does. `left`: how long ago the window closed because it lost the keyboard, if that is how it closed. The press that
/// closed it that way must not open it again.
pub(super) fn menubar_press(shown: bool, left: Option<std::time::Duration>) -> MenubarPress {
    if shown {
        MenubarPress::Close
    } else if left.is_some_and(|d| d < SAME_PRESS) {
        MenubarPress::Nothing
    } else {
        MenubarPress::Open
    }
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
        id == PALETTE_WINDOW || id == MENUBAR_WINDOW || id == ISLAND_WINDOW
    }

    pub fn hide_aux(&mut self, id: &str) {
        if id == PALETTE_WINDOW {
            self.hide_palette();
        } else if id == MENUBAR_WINDOW {
            self.hide_menubar();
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

    fn build_aux(&mut self, target: &EventLoopWindowTarget<UserEvent>, id: &str, url: String, title: &str, (w, h): (f64, f64), style: AuxStyle) -> Option<AuxWin> {
        let wb = crate::titlebar::floating_panel_builder(title, w, h);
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
            AuxStyle::Island => crate::macos::configure_island_panel(&window),
        }
        #[cfg(target_os = "linux")]
        crate::gtk_window::dress_panel(&window);
        #[cfg(not(target_os = "macos"))]
        let _ = style;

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
        Some(AuxWin { view, layer, window, shown: false, idle: AuxIdle::default(), non_activating })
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

    pub fn push_menubar_state(&self) {
        if let Some(m) = &self.menubar {
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(m.shown, &self.last_snapshot));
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

    /// The island page mounted: give it the latest glance model (or ask the main shell for one).
    pub fn push_island_state(&self) {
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
            i.window.set_inner_size(LogicalSize::new(r.w, r.h));
            i.window.set_outer_position(LogicalPosition::new(r.x, r.y));
            let _ = i.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: r.w, h: r.h }.to_rect());
            let _ = i.view.evaluate_script(&scripts::island_shape_script(g.has_notch, screen.safe_top, self.island_expanded));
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

    /// Open the menu bar window, or close it when it is open: a click on the icon, its system-wide key, or the shell's command.
    pub fn toggle_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, ask: MenubarAsk) {
        let left = self.menubar_left.take().map(|at| at.elapsed());
        match menubar_press(self.menubar.as_ref().is_some_and(|m| m.shown), left) {
            MenubarPress::Close => self.hide_menubar(),
            MenubarPress::Nothing => {}
            MenubarPress::Open => self.open_menubar(target, ask),
        }
    }

    fn open_menubar(&mut self, target: &EventLoopWindowTarget<UserEvent>, ask: MenubarAsk) {
        self.hide_palette();
        if self.menubar.is_none() {
            let url = crate::ipc::menubar_url(&self.environments.local.url);
            // Like the palette, it takes the keyboard without bringing Mini forward, so closing it leaves the person in the app they were in.
            self.menubar = self.build_aux(target, MENUBAR_WINDOW, url, "Mini", (MENUBAR_W, self.menubar_h), AuxStyle::QuickEntry(12.0));
        }
        let (anchor, work_area) = menubar_place(target, ask);
        let (x, y, w, h) = crate::window_state::popover_rect(anchor, work_area, MENUBAR_W, self.menubar_h);
        self.menubar_at = Some((anchor, work_area));

        #[cfg(target_os = "linux")]
        if let Some(m) = &self.menubar {
            crate::gtk_window::set_panel_parent(&m.window, self.panel_parent().as_deref());
        }
        if let Some(m) = self.menubar.as_mut() {
            m.window.set_inner_size(LogicalSize::new(w, h));
            m.window.set_outer_position(LogicalPosition::new(x, y));
            #[cfg(any(target_os = "macos", windows))]
            let _ = m.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
            m.show_with_keyboard();
            m.shown = true;
            m.idle.shown();
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(true, &self.last_snapshot));
            if let Some(model) = self.glance.latest() {
                let _ = m.view.evaluate_script(&scripts::glance_script(model));
            }
            // The main shell watches the widgets placed in the menu bar only while the popover is on screen.
            self.run_in_shell(&scripts::glance_watch_script(true, self.glance.latest().is_none()));
        }
    }

    /// Fit the popover to its content. It keeps hanging from the tray icon, so with a tray at the bottom of the screen it grows upwards.
    pub fn size_menubar(&mut self, height: f64) {
        let h = height.clamp(MENUBAR_MIN_H, MENUBAR_MAX_H).round();
        if h == self.menubar_h {
            return;
        }
        self.menubar_h = h;
        let (Some(m), Some((anchor, work_area))) = (self.menubar.as_ref().filter(|m| m.shown), self.menubar_at) else { return };
        let (x, y, w, h) = crate::window_state::popover_rect(anchor, work_area, MENUBAR_W, h);
        m.window.set_inner_size(LogicalSize::new(w, h));
        m.window.set_outer_position(LogicalPosition::new(x, y));
        #[cfg(any(target_os = "macos", windows))]
        let _ = m.view.set_bounds(Bounds { x: 0.0, y: 0.0, w, h }.to_rect());
    }

    pub fn hide_menubar(&mut self) {
        if let Some(m) = self.menubar.as_mut() {
            if m.shown {
                m.shown = false;
                if RELEASE_HIDDEN_AUX {
                    m.idle.hidden(Instant::now(), self.pressure);
                }
                m.window.set_visible(false);
                let _ = m.view.evaluate_script(&scripts::menubar_shown_script(false, &self.last_snapshot));
                self.run_in_shell(&scripts::glance_watch_script(false, false));
            }
        }
    }

    pub fn sync_background_snapshot(&mut self, snap: &mini_host::background::Snapshot) {
        self.island_on = self.desktop_services && snap.prefs.island;
        let locked = snap.glance.locked;
        self.locked = locked;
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
            let _ = m.view.evaluate_script(&scripts::menubar_shown_script(m.shown, &self.last_snapshot));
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
