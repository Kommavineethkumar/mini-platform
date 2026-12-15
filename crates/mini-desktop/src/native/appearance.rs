//! Window themes, native backdrops and glass layers.
use super::*;

impl Native {
    /// Follow the shell's theme (macOS window appearance, the Windows title bar and Mica; on Linux the app-wide GTK
    /// dark preference, or the desktop's own for System: see `gtk_appearance.rs`).
    pub fn set_appearance(&self, id: &str, appearance: crate::ipc::Appearance) {
        #[cfg(target_os = "macos")]
        if id == MAIN_WINDOW {
            if let Some(p) = &self.palette {
                crate::macos::set_appearance(&p.window, appearance);
            }
            if let Some(m) = &self.menubar {
                crate::macos::set_appearance(&m.window, appearance);
            }
        }
        let Some(w) = self.win(id) else { return };
        #[cfg(target_os = "macos")]
        {
            crate::macos::set_appearance(&w.window, appearance);
            // AppKit lays the title bar out again inside `setAppearance:`: its container returns to its own height while
            // the window buttons keep the origin computed for ours, which left them flush with the window's top edge (18 pt
            // above their row) from a light/dark change until the next resize. Put them back on their row now.
            crate::macos::place_traffic_lights(&w.window, matches!(w.kind, WinKind::Pop(_)));
        }
        #[cfg(windows)]
        crate::win::set_appearance(&w.window, appearance, self.effects.active);
        #[cfg(target_os = "linux")]
        {
            let _ = w;
            crate::gtk_appearance::set_appearance(appearance);
        }
    }

    /// The shell painted a new ground (theme or pack change). The main window's is kept so a shell built later (a pop-out,
    /// or one rebuilt for another environment) starts from it. Without a backdrop the live web view takes the colour now,
    /// so a resize on Windows or Linux shows the theme, not the colour it was built with. A transparent (vibrant) window
    /// keeps showing the backdrop; macOS has no web view background colour, so there it does nothing.
    pub fn set_ground(&mut self, id: &str, ground: crate::window_state::Ground) {
        if id == MAIN_WINDOW {
            self.ground = Some(ground);
        }
        if self.vibrant {
            return;
        }
        let Some(w) = self.win(id) else { return };
        let [r, g, b] = ground.rgb;
        if let Err(error) = w.main.set_background_color((r, g, b, 255)) {
            tracing::debug!("the shell web view kept its ground: {error}");
        }
    }

    /// Settings › Appearance › Window backdrop: save a new choice (it takes effect at the next start, since the main
    /// window cannot become transparent once created), then tell the asking shell what is saved, what this start asked
    /// for, what the window really shows, and whether `MINI_WINDOWS_BACKDROP` overrides the choice.
    pub fn backdrop(&self, id: &str, choice: Option<crate::window_state::Backdrop>, profile: &std::path::Path) {
        use crate::window_state::Backdrop;
        if let Some(b) = choice {
            b.save_with(profile, self.saver());
        }
        let saved = choice.unwrap_or_else(|| Backdrop::load(profile));
        let (wanted, active) = (self.effects.wanted, self.effects.active);
        self.run_in_shell_of(id, &Backdrop::state_script(saved, wanted, active, Backdrop::env_override()));
    }

    /// The person's Reduce transparency choice is "Off" (`on`) or no longer is: every shell window keeps its glass while
    /// the system's Reduce Transparency is on, or follows the system again. Any window may say so; the choice is one
    /// per profile, so it applies to all of them and to the windows opened later.
    pub fn set_forced_glass(&mut self, on: bool) {
        self.forced_glass = on;
        let ids: Vec<String> = self.windows.keys().cloned().collect();
        for id in ids {
            self.apply_forced_glass(&id);
        }
    }

    /// The system's Reduce Transparency, Increase Contrast or Low Power Mode changed: every window, key or not, takes
    /// it up. Native Liquid Glass that the machine can no longer draw, or should not while saving power, is taken down
    /// and its shell told, so it falls back to Classic.
    pub fn display_options_changed(&mut self) {
        let ids: Vec<String> = self.windows.keys().cloned().collect();
        for id in ids {
            #[cfg(target_os = "macos")]
            if let Some(w) = self.windows.get_mut(&id) {
                let low_power = crate::engine_warmup::low_power_mode();
                if w.glass.is_some() && (low_power || !crate::glass::supported()) {
                    w.glass = None;
                }
                // Every shell hears the new state, glass or not: support may have come back, and contrast may differ.
                let script = crate::glass::state_script(crate::glass::supported(), w.glass.is_some(), crate::glass::increase_contrast(), low_power);
                let _ = w.main.evaluate_script(&script);
            }
            self.apply_forced_glass(&id);
        }
    }

    /// Bring window `id` in line with [`Native::set_forced_glass`] (macOS; nothing elsewhere).
    fn apply_forced_glass(&self, id: &str) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(id) {
            crate::macos::set_forced_glass(&w.window, self.forced_glass, w.glass.is_some());
        }
        #[cfg(not(target_os = "macos"))]
        let _ = id;
    }

    /// A shell reported its viewport size: learn WebKit's top inset (if any) and re-place that window's pages.
    pub fn set_viewport(&mut self, id: &str, css_w: f64, css_h: f64) {
        let Some(w) = self.windows.get_mut(id) else { return };
        let size = w.window.inner_size().to_logical::<f64>(w.window.scale_factor());
        if w.viewport.learn(size.width, size.height, css_w, css_h) {
            if w.viewport.top_inset > 0.0 {
                tracing::warn!(window = %id, inset = w.viewport.top_inset, "the shell starts below the window's top; pages are placed with that offset");
            }
            self.replace_all(id);
        }
    }

    /// A shell's native Liquid Glass: `config` turns it on or off and picks the wallpaper and the light, answering with
    /// whether glass is supported and on; `sync` shows exactly the listed panels and `pointer` moves the sheen (both
    /// ignored while glass is off). Glass is macOS 26 only: elsewhere `config` answers unsupported and the rest does
    /// nothing.
    pub fn glass(&mut self, id: &str, msg: crate::glass::GlassIpc) {
        use crate::glass::{state_script, GlassIpc};
        let Some(w) = self.windows.get_mut(id) else { return };
        #[cfg(target_os = "macos")]
        match msg {
            GlassIpc::Config { enabled, wallpaper, reflection } => {
                // Reduce transparency "Off" keeps asking for glass under the system's Reduce Transparency, which
                // native glass cannot be drawn under: the window stays Classic, with the forced blur behind it.
                // Low Power Mode keeps the window solid: a shell that has not heard of it yet may still ask for glass.
                let low_power = crate::engine_warmup::low_power_mode();
                if !enabled || low_power || !crate::glass::supported() {
                    w.glass = None;
                } else if w.glass.is_none() {
                    w.glass = crate::glass::GlassLayer::install(&w.main.webview());
                }
                let contrast = crate::glass::increase_contrast();
                if let Some(g) = &mut w.glass {
                    g.set_wallpaper(wallpaper.as_deref());
                    g.set_contrast(contrast);
                    g.set_reflection(reflection);
                }
                let _ = w.main.evaluate_script(&state_script(crate::glass::supported(), w.glass.is_some(), contrast, low_power));
                // Taking glass down shows the vibrancy view again; forced glass decides afresh whether it stays shown.
                self.apply_forced_glass(id);
            }
            GlassIpc::Sync(panels) => {
                if let Some(g) = &mut w.glass {
                    g.apply(&panels, w.viewport, w.window.scale_factor());
                }
            }
            GlassIpc::Pointer { x, y } => {
                if let Some(g) = &mut w.glass {
                    g.point(x, y);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        if let GlassIpc::Config { .. } = msg {
            let _ = w.main.evaluate_script(&state_script(false, false, false, false));
        }
    }

    /// App window `id` became key (`true`) or stopped being key: its glass dims while it is not. Becoming key also
    /// re-reads Increase Contrast (changing it in System Settings takes the keyboard away and back) and, when it
    /// changed, tells the shell again with the glass state.
    pub fn glass_key(&mut self, id: &str, key: bool) {
        // The system's Reduce Transparency may have changed while the window was not key (there is no observer for it).
        if key && self.forced_glass {
            self.apply_forced_glass(id);
        }
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get_mut(id) {
            let Some(g) = &mut w.glass else { return };
            g.set_active(key);
            let contrast = crate::glass::increase_contrast();
            if key && g.set_contrast(contrast) {
                let _ = w.main.evaluate_script(&crate::glass::state_script(crate::glass::supported(), true, contrast, crate::engine_warmup::low_power_mode()));
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (id, key);
    }

    /// Keep a window's shell view as large as the window (macOS and Windows child views do not follow the
    /// window by themselves), and re-place its pages: their AppKit frames are measured from the bottom, which moved.
    pub fn resize_window(&mut self, id: &str) {
        let Some(w) = self.windows.get_mut(id) else { return };
        let size = w.window.inner_size().to_logical::<f64>(w.window.scale_factor());
        let logical = (size.width, size.height);
        // A minimized, off-stage (Stage Manager) or mid-animation window reports a zero or sliver size. That is not a
        // layout: keep the last real one, so the shell and its pages are not squeezed flat and then re-placed.
        if !geometry::is_usable_window_size(logical.0, logical.1) {
            return;
        }
        let fs = Current::full_screen(&w.window);
        let prev_logical = w.last_logical_size;
        if prev_logical.is_some_and(|(pw, ph)| (pw - logical.0).abs() < 0.01 && (ph - logical.1).abs() < 0.01) && fs == w.full_screen {
            return;
        }
        w.last_logical_size = Some(logical);
        #[cfg(any(target_os = "macos", windows))]
        {
            let _ = w.main.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
        }
        #[cfg(target_os = "macos")]
        crate::macos::place_traffic_lights(&w.window, matches!(w.kind, WinKind::Pop(_)));
        // Entering and leaving full screen both resize the window.
        self.push_full_screen(id, false);
        self.replace_all_resized(id, prev_logical, logical);
    }

    /// Tell window `id`'s shell whether the window is in full screen, when that changed since it was last told
    /// (`force`: tell it anyway, for a shell that has just loaded). The shell releases the room it keeps for macOS's
    /// window buttons while they are hidden there.
    pub fn push_full_screen(&mut self, id: &str, force: bool) {
        let Some(w) = self.windows.get_mut(id) else { return };
        let on = Current::full_screen(&w.window);
        if on == w.full_screen && !force {
            return;
        }
        w.full_screen = on;
        let _ = w.main.evaluate_script(&scripts::full_screen_script(on));
    }

    /// Tell window `id`'s shell whether the window is key (`key`), so it dims its chrome while the window is not. macOS
    /// only: the shells of other platforms are never told, and keep their chrome as it is. Windows without a shell of
    /// their own (palette, menu bar popover, island) are not in the table and are skipped.
    pub fn push_window_key(&self, id: &str, key: bool) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(id) {
            let _ = w.main.evaluate_script(&scripts::window_key_script(key));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (id, key);
    }

    /// The same, with the window's state as it is now: for a shell that has just loaded, which missed the events.
    pub fn push_window_key_now(&self, id: &str) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(id) {
            self.push_window_key(id, crate::macos::is_key_window(&w.window));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = id;
    }

}
