//! Page visibility, occlusion and recovery after a web process exits.
use super::*;

impl Native {
    /// WebKit and the CEF sibling present independently. A one-point snapshot
    /// requests a public after-screen-updates callback only when uncovering
    /// the sidebar. Discard the image and release the wait on errors too.
    #[cfg(target_os = "macos")]
    pub fn after_shell_update(&self, win: &str, done: impl Fn() + 'static) {
        use objc2_foundation::{MainThreadMarker, NSError, NSPoint, NSRect, NSSize};
        use objc2_web_kit::WKSnapshotConfiguration;
        let (Some(window), Some(mtm)) = (self.windows.get(win), MainThreadMarker::new()) else {
            return done();
        };
        let wk = window.main.webview();
        let callback = block2::RcBlock::new(move |_: *mut objc2_app_kit::NSImage, _: *mut NSError| done());
        unsafe {
            let config = WKSnapshotConfiguration::new(mtm);
            config.setRect(NSRect::new(NSPoint::new(0., 0.), NSSize::new(1., 1.)));
            config.setAfterScreenUpdates(true);
            wk.takeSnapshotWithConfiguration_completionHandler(Some(&config), &callback);
        }
    }

    // ------------------------------------------------------------ occlusion (CONTRACT § 5), per window

    /// A window's shell holds (`on`, also its heartbeat) or releases occlusion. Only that window's pages are swapped
    /// (or, `lift` on macOS, drawn under the lifted shell).
    pub fn occlude(&mut self, win: &str, on: bool, lift: bool, backdrop: bool, region: Option<crate::occlusion::Region>) {
        // Every open overlay is a small box, whether or not this system can draw it over live pages.
        let small = lift;
        #[cfg(target_os = "macos")]
        let lift = allow_live_overlay(lift, backdrop, can_override_hit_test());
        #[cfg(not(target_os = "macos"))]
        let lift = allow_live_overlay(lift, backdrop, true);
        if !self.windows.contains_key(win) { return; }
        let fx = if on {
            let visible = self.visible_pages(win);
            let (o, now) = (&mut self.windows.get_mut(win).unwrap().occlusion, Instant::now());
            let mut fx = o.on_over(visible.clone(), lift, region, now);
            if small { fx.extend(o.refresh(visible, now)); }
            fx
        } else {
            self.windows.get_mut(win).unwrap().occlusion.off()
        };
        self.apply(win, fx);
    }

    /// The ids of window `win`'s visible pages, sorted.
    fn visible_pages(&self, win: &str) -> Vec<String> {
        let mut visible: Vec<String> = self
            .children
            .iter()
            .filter(|(id, c)| c.window == win && self.registry.get(id).is_some_and(|e| e.visible))
            .map(|(id, _)| id.clone())
            .collect();
        // Built-in Chromium pages are views of another kind, kept outside `children`; they get a picture too.
        #[cfg(target_os = "macos")]
        visible.extend(crate::cef_surface::visible_page_ids(win));
        visible.sort();
        visible
    }

    /// Where a lifted shell's overlays are (`overlayRects`, lifted generation `seq`).
    pub fn overlay_region(&mut self, win: &str, seq: u64, region: crate::occlusion::Region) {
        let Some(w) = self.windows.get_mut(win) else { return };
        let fx = w.occlusion.region(seq, region);
        self.apply(win, fx);
    }

    /// The lifted shell's geometry in window logical points: its visible pages and overlay boxes.
    #[cfg(target_os = "macos")]
    fn lift_geometry(&self, win: &str) -> Option<crate::lift::Geometry> {
        use crate::occlusion::Rect;
        let w = self.windows.get(win)?;
        let region = w.occlusion.lift_region()?;
        let rect = |b: Bounds| Rect { x: b.x, y: b.y, w: b.w, h: b.h };
        let mut pages: Vec<Rect> = self
            .children
            .iter()
            .filter(|(id, c)| c.window == win && self.registry.get(id).is_some_and(|e| e.visible))
            .map(|(_, c)| rect(w.viewport.to_window(c.bounds)))
            .collect();
        for (x, y, bw, bh) in crate::cef_surface::visible_window_rects(win) {
            pages.push(Rect { x, y, w: bw, h: bh });
        }
        let zoom = if w.viewport.zoom.is_finite() && w.viewport.zoom > 0.0 { w.viewport.zoom } else { 1.0 };
        let boxes = region
            .boxes
            .iter()
            .map(|b| (rect(w.viewport.to_window(Bounds { x: b.rect.x, y: b.rect.y, w: b.rect.w, h: b.rect.h })), b.radius * zoom))
            .collect();
        Some(crate::lift::Geometry { pages, boxes, modal: region.modal, keyboard: region.keyboard })
    }

    /// Linux: shape this window's pages around the lifted shell's overlay boxes (`lift_gtk`). `false` when a shown
    /// page cannot be shaped (the caller falls back to snapshots).
    #[cfg(target_os = "linux")]
    fn shape_pages(&self, win: &str) -> bool {
        use crate::occlusion::Rect;
        use gtk::prelude::*;
        let Some(w) = self.windows.get(win) else { return false };
        let Some(region) = w.occlusion.lift_region() else { return false };
        let rect = |b: Bounds| Rect { x: b.x, y: b.y, w: b.w, h: b.h };
        let scale = w.window.scale_factor();
        let pages: Vec<crate::lift_gtk::Page> = self
            .children
            .iter()
            .filter(|(_, c)| c.window == win)
            .map(|(id, c)| crate::lift_gtk::Page {
                widget: c.view.webview().upcast(),
                rect: rect(geometry::snap(w.viewport.to_window(c.bounds), scale)),
                shown: self.registry.get(id).is_some_and(|e| e.visible),
            })
            .collect();
        let boxes = region.boxes.iter().map(|b| rect(w.viewport.to_window(Bounds { x: b.rect.x, y: b.rect.y, w: b.rect.w, h: b.rect.h }))).collect();
        let g = crate::lift_gtk::Geometry { boxes, modal: region.modal, keyboard: region.keyboard };
        crate::lift_gtk::shape(&w.main.webview().upcast(), &pages, &g)
    }

    /// Redraw a lifted shell's mask and hit region (a page moved, opened, closed or changed visibility).
    pub(super) fn refresh_lift(&mut self, win: &str) {
        #[cfg(target_os = "macos")]
        if let Some(g) = self.lift_geometry(win) {
            crate::lift::update(&self.windows[win].main.webview(), g);
        }
        #[cfg(target_os = "linux")]
        let _ = self.shape_pages(win);
        #[cfg(windows)]
        let _ = win;
    }

    /// A built-in Chromium page opened, moved, closed or changed visibility. These pages are not in `children`, so
    /// nothing else redraws a lifted shell's cut-outs around them; without this the shell would keep covering the
    /// place a page moved to, or leave a hole where one was.
    pub fn cef_pages_changed(&mut self) {
        let lifted: Vec<String> = self.windows.iter().filter(|(_, w)| w.occlusion.lifted()).map(|(id, _)| id.clone()).collect();
        for win in lifted {
            self.refresh_lift(&win);
        }
    }

    pub fn occlusion_painted(&mut self, win: &str, seq: u64) {
        let Some(w) = self.windows.get_mut(win) else { return };
        let fx = w.occlusion.painted(seq);
        self.apply(win, fx);
    }

    pub fn note(&mut self, note: NativeNote) {
        match note {
            NativeNote::Shot { win, gen, id, data } => {
                // Where the picture goes, in the shell's CSS pixels: a page's last bounds.
                let bounds = self.children.get(&id).map(|c| c.bounds);
                #[cfg(target_os = "macos")]
                let bounds = bounds.or_else(|| {
                    let (x, y, w, h) = crate::cef_surface::visible_window_rect(&id)?;
                    Some(self.windows.get(&win)?.viewport.to_css(Bounds { x, y, w, h }))
                });
                let shot = match (data, bounds) {
                    (Ok(data), Some(b)) => Some(Shot { id: id.clone(), x: b.x, y: b.y, w: b.w, h: b.h, data }),
                    (Err(e), _) => {
                        tracing::debug!(page = %id, "snapshot failed: {e}");
                        None
                    }
                    _ => None,
                };
                let Some(w) = self.windows.get_mut(&win) else { return };
                let fx = w.occlusion.shot(gen, &id, shot, Instant::now());
                self.apply(&win, fx);
            }
            NativeNote::PopHandoffAnswered { opener, win, nonce, params, accepted, seq, answer_opener } => {
                if accepted {
                    // On time or late, the window holds these params now (unless a newer handoff was accepted first).
                    if let Some(WinCtx { kind: WinKind::Pop(p), .. }) = self.windows.get_mut(&win) {
                        if p.handoff.get_mut().accepted(seq) { p.params = Some(params); }
                    }
                }
                if !answer_opener {
                    tracing::debug!(window = %win, seq, accepted, "late pop-out handoff answer (the opener was told unconfirmed)");
                } else if accepted {
                    self.answer_handoff(&opener, &win, &nonce, Ok(()));
                } else {
                    self.answer_handoff(&opener, &win, &nonce, Err("That window could not take the request. Try again when it is ready."));
                }
            }
            #[cfg(target_os = "linux")]
            NativeNote::MenubarDrop(answer) => self.tell_files(&answer),
            NativeNote::SystemAppsScanned(apps) => self.system_apps_scanned(apps),
            NativeNote::SystemAppIcons { win, icons } => self.system_app_icons_read(&win, &icons),
            NativeNote::AgentNeedsBundle(call) => match self.child(&call.id) {
                Ok(c) => call.run_with_bundle(c),
                Err(e) => call.finish(Err(e)),
            },
            NativeNote::PopHandoffUnconfirmed { opener, win, nonce } => {
                // Unknown, not refused: the shell may hold it (saved) and deliver it. The opener keeps its source view
                // (it closes it only on `ok:true`), so the worst case is a duplicate, never a lost view.
                self.answer_unconfirmed(&opener, &win, &nonce);
            }
            NativeNote::PopHandoffExpired { win, nonce } => {
                let withdrawn = match self.windows.get_mut(&win) {
                    Some(WinCtx { kind: WinKind::Pop(p), .. }) => p.handoff.get_mut().withdraw(&nonce),
                    _ => None,
                };
                if let Some(held) = withdrawn {
                    self.answer_handoff(&held.opener, &win, &nonce, Err("That window is still loading. Try again in a moment."));
                }
            }
            NativeNote::PagePress { page, owner_gen } => {
                let Some(owner) = self.registry.get(&page) else { return };
                if !owner.visible || owner.owner_gen != owner_gen { return; }
                // A press is when a single-page app changes route: look at URLs every tick for a while.
                self.url_poll.activity(Instant::now());
                let dismiss = self.edge.allow(&owner.window, Edge::PagePress, Instant::now());
                self.run_in_shell_of(&owner.window, &crate::scripts::native_page_press_script(&owner.view_instance, dismiss));
            }
            NativeNote::PageShell { window, script } => self.run_in_shell_of(&window, &script),
            NativeNote::PageKeysStale { page } => self.tell_page_keys(&page),
            NativeNote::ShellGone { win } => {
                // Nothing in the window can ask for this: the page went with its process. The shell restores its panes
                // from what it saved, as after any reload.
                if !self.shell_revivals.allow(&win, Instant::now()) {
                    tracing::warn!(window = %win, "the shell's web content process keeps ending; not loading it again");
                    return;
                }
                let Some(w) = self.win(&win) else { return };
                tracing::warn!(window = %win, "the shell's web content process ended; loading the shell again");
                if let Err(error) = w.main.reload() {
                    tracing::warn!(window = %win, "could not load the shell again: {error}");
                }
            }
            NativeNote::ShellLoading { win } => {
                // A reloaded shell holds nothing: never leave pages hidden behind it.
                let Some(w) = self.windows.get_mut(&win) else { return };
                if let WinKind::Pop(p) = &mut w.kind { p.handoff.get_mut().loading(); }
                let fx = w.occlusion.off();
                self.apply(&win, fx);
            }
        }
    }

    /// Occlusion timers (lost acknowledgement, slow snapshots, expired lease), for every window; also the prompts'
    /// expiry and the release of a palette or menu bar popover hidden long enough.
    pub fn tick_occlusion(&mut self) {
        let now = Instant::now();
        // Prompts nobody answered get their safe answer (CONTRACT § 3.1.1).
        self.shared.expire(now);
        self.release_hidden_aux(now, self.pressure);
        if !self.windows.values().any(|w| w.occlusion.next_deadline().is_some_and(|d| d <= now)) {
            return;
        }
        let ids: Vec<String> = self
            .windows
            .iter()
            .filter(|(_, w)| w.occlusion.next_deadline().is_some_and(|d| d <= now))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let Some(w) = self.windows.get_mut(&id) else { continue };
            let fx = w.occlusion.tick(now);
            self.apply(&id, fx);
        }
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        let aux = [&self.palette, &self.menubar].into_iter().flatten().filter(|a| !a.holds || self.pressure >= PressureLevel::Critical).filter_map(|a| a.idle.deadline());
        // The idle URL look wakes the loop; once due it makes `needs_tick` true and runs with the tick.
        let url = self.url_poll_deadline(Instant::now());
        self.windows.values().filter_map(|w| w.occlusion.next_deadline()).chain(self.shared.next_deadline()).chain(aux).chain(url).min()
    }

    /// The OS memory pressure settled at `level`: at Warning or worse, let go of a hidden palette and menu bar popover
    /// now instead of after [`AUX_KEEP_HIDDEN`]; one hidden later, while it stays there, goes at the next deadline check.
    /// A shown one stays; Normal lets nothing go early.
    pub fn release_hidden_aux_now(&mut self, level: PressureLevel) {
        self.pressure = level;
        self.release_hidden_aux(Instant::now(), level);
    }

    /// Let go of the palette and menu bar popover hidden for [`AUX_KEEP_HIDDEN`] (or hidden at all, under `pressure`;
    /// see [`aux_release_due`]): their webviews and WebContent processes go; the next open builds them again through
    /// the same [`Native::build_aux`] call as the first open (same URL, token, CSP and bridge rules). Nothing keeps a reference: the tao id leaves `by_tao` and the window's bridge is forgotten, so a late message from the old page is stale.
    pub(super) fn release_hidden_aux(&mut self, now: Instant, pressure: PressureLevel) {
        for (id, slot) in [(PALETTE_WINDOW, &mut self.palette), (MENUBAR_WINDOW, &mut self.menubar)] {
            if !slot.as_ref().is_some_and(|a| aux_release_due(a.shown, a.idle, a.holds, now, pressure)) {
                continue;
            }
            let Some(a) = slot.take() else { continue };
            self.by_tao.remove(&a.window.id());
            self.bridges.forget(id);
            a.window.set_visible(false);
            tracing::debug!(aux = %id, "released a hidden auxiliary window");
        }
    }

    pub(super) fn apply(&mut self, win: &str, effects: Vec<Effect>) {
        for fx in effects {
            match fx {
                Effect::Snapshot { gen, ids } => {
                    for id in ids {
                        let Some(c) = self.children.get(&id) else {
                            #[cfg(target_os = "macos")]
                            {
                                let notify = self.notify.clone();
                                let (page, window) = (id.clone(), win.to_string());
                                if crate::cef_surface::snapshot(&id, Box::new(move |data| notify(NativeNote::Shot { win: window, gen, id: page, data }))) {
                                    continue;
                                }
                            }
                            let more = self.windows.get_mut(win).map(|w| w.occlusion.forget(&id, Instant::now())).unwrap_or_default();
                            self.apply(win, more);
                            continue;
                        };
                        let notify = self.notify.clone();
                        let (page, window) = (id.clone(), win.to_string());
                        snapshot(&c.view, Box::new(move |data| notify(NativeNote::Shot { win: window, gen, id: page, data })));
                    }
                }
                Effect::Paint { gen, shots } => {
                    let mut msg = crate::occlusion::paint_message(gen, &shots);
                    // An empty window is already hidden. Failed captures can also have no shots but still need Hide.
                    msg["waitForHide"] = json!(!self.windows[win].occlusion.hiding());
                    self.run_in_shell_of(win, &scripts::occlusion_script(&msg));
                }
                Effect::Hide => {
                    let mut hidden = true;
                    for c in self.children.values().filter(|c| c.window == win) {
                        if let Err(error) = c.set_visible(false) {
                            tracing::warn!(window = %win, %error, "could not hide native page for overlay");
                            hidden = false;
                        }
                    }
                    // CEF pages are layer-backed views outside `children`; they would otherwise stay above the shell.
                    #[cfg(target_os = "macos")]
                    crate::cef_surface::hide_for_overlay(win, true);
                    // The same confirmation follows either the shell's paint acknowledgement or the native deadline.
                    if hidden {
                        if let Some(gen) = self.windows[win].occlusion.generation() {
                            self.run_in_shell_of(win, &format!("window.__MINI_SHELL__?.occlusionHidden?.({gen})"));
                        }
                    }
                }
                Effect::Show => {
                    for (id, c) in self.children.iter().filter(|(_, c)| c.window == win) {
                        if self.registry.get(id).is_some_and(|e| e.visible) {
                            let _ = c.set_visible(true);
                        }
                    }
                    #[cfg(target_os = "macos")]
                    crate::cef_surface::hide_for_overlay(win, false);
                }
                Effect::Clear { gen } => self.run_in_shell_of(win, &scripts::occlusion_script(&json!({ "seq": gen, "pages": [], "done": true }))),
                Effect::Lift { gen } => {
                    #[cfg(target_os = "macos")]
                    let lifted = match (self.windows.get(win), self.lift_geometry(win)) {
                        (Some(w), Some(g)) => crate::lift::lift(&w.main.webview(), g, can_override_hit_test()),
                        _ => false,
                    };
                    #[cfg(target_os = "linux")]
                    let lifted = self.shape_pages(win);
                    #[cfg(windows)]
                    let lifted = false;
                    if lifted {
                        self.run_in_shell_of(win, &scripts::occlusion_script(&json!({ "seq": gen, "lifted": true, "pages": [] })));
                    } else {
                        // Never again for this window: snapshots for this hold and every later one.
                        tracing::debug!(window = %win, "could not lift the shell; using snapshots");
                        let visible = self.visible_pages(win);
                        let more = self.windows.get_mut(win).map(|w| w.occlusion.give_up_lifting(visible, Instant::now())).unwrap_or_default();
                        self.apply(win, more);
                    }
                }
                Effect::Lower => {
                    #[cfg(target_os = "macos")]
                    if let Some(w) = self.windows.get(win) {
                        crate::lift::lower(&w.main.webview());
                    }
                    #[cfg(target_os = "linux")]
                    if let Some(w) = self.windows.get(win) {
                        use gtk::prelude::*;
                        let pages: Vec<gtk::Widget> = self.children.values().filter(|c| c.window == win).map(|c| c.view.webview().upcast()).collect();
                        crate::lift_gtk::lower(&w.main.webview().upcast(), &pages);
                    }
                }
                Effect::Region => self.refresh_lift(win),
            }
        }
    }

    /// Is this window's occlusion hiding its pages right now?
    pub(super) fn hiding(&self, win: &str) -> bool {
        self.win(win).is_some_and(|w| w.occlusion.hiding())
    }
}
