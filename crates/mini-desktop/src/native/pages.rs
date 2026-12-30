//! Owned browser commands, child page lifetime, layout and downloads.
use super::*;
use crate::geometry::PageCorners;

impl Native {
    /// Tell what the page did that no load event says (`page_watch.rs`). True when there was something to tell.
    pub(super) fn look_at_page(&mut self, id: &str) -> bool {
        use crate::page_watch::Tell;
        let (Some(c), Some(page)) = (self.children.get_mut(id), self.registry.get(id)) else { return false };
        let url = current_url(&c.view).unwrap_or_default();
        let (event, fields) = match c.watch.look(&page, &url, is_loading(&c.view)) {
            Tell::Nothing => return false,
            Tell::Starting => ("starting", json!({ "url": url })),
            Tell::Moved { loading } => {
                self.registry.set_url(id, &url);
                ("navigated", loading.map_or_else(|| json!({ "url": url }), |l| json!({ "url": url, "loading": l })))
            }
            Tell::Stayed => ("navigated", json!({ "url": url, "loading": false })),
        };
        if fields["loading"] == json!(false) {
            self.registry.set_loading(id, false);
        }
        Emitter { sink: self.sink.clone(), app_id: page.app_id, id: id.to_string() }.emit(event, fields);
        true
    }

    /// Mini sent the page somewhere: how that ends is told also when no document comes of it.
    fn page_sent(&mut self, id: &str) {
        if let (Some(c), Some(page)) = (self.children.get_mut(id), self.registry.get(id)) {
            c.watch.sent(&page);
        }
    }

    pub(super) fn child(&self, id: &str) -> MiniResult<&Child> {
        self.children.get(id).ok_or_else(|| MiniError::not_found("That page is not open."))
    }

    pub(super) fn mark_active(&self, id: &str) {
        if let Some(c) = self.children.get(id) {
            self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(c.store, id.to_string());
        }
    }

    /// Run one command. Commands that wait for the page (`eval`, `find`, fill) answer from a callback.
    pub fn exec(&mut self, cmd: NativeCmd, reply: Reply) {
        // A command (an automation click, an `eval`) may move a single-page app to another route without a load.
        self.url_poll.activity(Instant::now());
        let ticket = cmd.ticket(&self.registry);
        let cmd = match cmd.check_owner(&self.registry) {
            Ok(cmd) => cmd,
            Err(error) => { let _ = reply.send(Err(error)); return; }
        };
        let slot: ReplySlot = Arc::new(Mutex::new(Some(reply)));
        let answer = |slot: &ReplySlot, r: MiniResult<Value>| {
            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(r);
            }
        };
        // A page that shows a message runs no script until it is answered, so it is not asked and nobody waits for it.
        if let NativeCmd::Eval { id, .. } | NativeCmd::Find { id, .. } | NativeCmd::Fill { id, .. } | NativeCmd::Capture { id, .. } | NativeCmd::Agent { id, .. } | NativeCmd::Frames { id } = &cmd {
            if self.shared.dialog_open(id) {
                return answer(&slot, Err(crate::automation::err::dialog_open()));
            }
            // What presses and types may itself bring the message up; the Browser tells that apart (agentPrompts.ts).
            if !matches!(cmd, NativeCmd::Agent { .. } | NativeCmd::Fill { .. }) {
                self.shared.waits_for(id, &slot);
            }
        }
        match cmd {
            NativeCmd::Eval { id, script } => {
                let r = self.child(&id).and_then(|c| {
                    let slot = slot.clone();
                    c.view
                        .evaluate_script_with_callback(&scripts::eval_wrapper(&script), move |raw| {
                            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                                let _ = tx.send(scripts::parse_eval_reply(&raw));
                            }
                        })
                        .map_err(to_mini)
                });
                if let Err(e) = r {
                    answer(&slot, Err(e));
                }
            }
            NativeCmd::Find { id, text, backwards } => {
                let r = self.child(&id).and_then(|c| find(&c.view, &text, backwards, slot.clone()));
                if let Err(e) = r {
                    answer(&slot, Err(e));
                }
            }
            NativeCmd::Fill { id, username, password } => {
                // The script holds the secrets; it is handed to the page and dropped, never logged.
                let r = self.child(&id).and_then(|c| {
                    let slot = slot.clone();
                    c.view
                        .evaluate_script_with_callback(&scripts::fill_script(&username, &password), move |raw| {
                            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                                let _ = tx.send(scripts::parse_fill_reply(&raw));
                            }
                        })
                        .map_err(to_mini)
                });
                if let Err(e) = r {
                    answer(&slot, Err(e));
                }
            }
            NativeCmd::Capture { id, area, format, quality } => match self.child(&id) {
                Ok(c) => {
                    let slot = slot.clone();
                    capture_view(c, area, format, quality, Box::new(move |r| reply_with(&slot, r)));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Print { id, pdf } => match self.child(&id) {
                Ok(c) => {
                    let slot = slot.clone();
                    print_view(c, pdf, Box::new(move |r| reply_with(&slot, r)));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Agent { id, func, args } => match self.child(&id) {
                Ok(c) => AgentCall { id, func, args, reply: AgentReply::Text, ticket, slot: slot.clone() }.run(c, &self.notify),
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Frames { id } => match self.child(&id) {
                Ok(c) => AgentCall { id, func: "frames".into(), args: vec![], reply: AgentReply::Result, ticket, slot: slot.clone() }.run(c, &self.notify),
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::SetStorePolicy { store, policy } => self.set_store_policy(store, policy, slot),
            NativeCmd::NativeInput { id, events } => match self.child(&id) {
                Ok(c) => {
                    let slot = slot.clone();
                    native_input(c, &events, ticket, Box::new(move |r| reply_with(&slot, r.map(|()| {
                        if Os::current().is_mac() { json!({ "delivered": true, "trusted": false }) } else { json!({ "trusted": true }) }
                    }))));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            NativeCmd::Answer(a) => {
                let taken = slot.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(reply) = taken {
                    self.shared.answer(a, reply);
                }
            }
            NativeCmd::Hold { id, request_id } => {
                let r = self.child(&id).and_then(|_| self.shared.hold(&id, &request_id));
                answer(&slot, r);
            }
            NativeCmd::PickFiles { .. } | NativeCmd::CookiesExport { .. } | NativeCmd::SiteData { .. } | NativeCmd::ClearStore { .. } | NativeCmd::CookiesImport { .. }
                if !self.desktop_services => {
                    answer(&slot, Err(MiniError::forbidden("Access to system files or persistent website data is unavailable in a desktop rehearsal.")));
                }
            NativeCmd::PickFiles { window, multiple, accept } => match self.windows.get(&window) {
                Some(w) => {
                    let slot = slot.clone();
                    crate::picker::pick(
                        &w.window,
                        multiple,
                        &accept,
                        Box::new(move |paths| {
                            let list: Vec<String> = paths.iter().map(|p| p.display().to_string()).collect();
                            reply_with(&slot, Ok(json!({ "paths": list })));
                        }),
                    );
                }
                None => answer(&slot, Err(MiniError::not_found("That window was closed."))),
            },
            NativeCmd::CookiesExport { store } => self.cookies_export(store, slot),
            NativeCmd::SiteData { store } => self.site_data(store, slot),
            NativeCmd::ClearStore { store } => self.clear_store(store, slot),
            NativeCmd::CookiesImport { store, cookies } => self.cookies_import(store, cookies, slot),
            NativeCmd::SetBlocked { id, hosts } => match self.child(&id) {
                Ok(c) => {
                    let (slot, n) = (slot.clone(), hosts.len());
                    set_blocked(c, &id, &hosts, Box::new(move |r| reply_with(&slot, r.map(|()| json!({ "ok": true, "blocked": n })))));
                }
                Err(e) => answer(&slot, Err(e)),
            },
            other => {
                let r = self.exec_sync(other);
                answer(&slot, r);
            }
        }
    }

    fn exec_sync(&mut self, cmd: NativeCmd) -> MiniResult<Value> {
        match cmd {
            NativeCmd::Create { id, app_id, view_instance: _, window, url, bounds, store, visible, third_party, start_ground, start_hold, stay_out, way_out, page_menu } => {
                self.create(&id, &app_id, &window, &url, bounds, store, visible, third_party, start_ground.as_deref(), &start_hold, stay_out, way_out, page_menu)?;
                Ok(json!({ "id": id }))
            }
            NativeCmd::Adopt { id, app_id, view_instance, fence } => {
                let child = self.child(&id)?;
                self.registry.adopt(&id, &app_id, &view_instance, &child.window, fence)
            }
            NativeCmd::Owned { .. } => Err(MiniError::internal("ownership wrapper was not checked")),
            NativeCmd::UpdateInspectorTitle { page_id, title } => {
                let updated = update_inspector_titles(self.inspectors.values_mut().map(|w| {
                    (w.page_id.as_deref(), &mut w.title, |title: &str| w.window.set_title(title))
                }), &page_id, &title);
                Ok(json!({ "updated": updated }))
            }
            NativeCmd::CloseInspectorPage { page_id } => {
                Ok(json!({ "closed": self.close_inspectors_for_page(&page_id) }))
            }
            NativeCmd::Navigate { id, url } => {
                if !self.desktop_services && !crate::ops::allow_shell_navigation(&self.environments.local.url, &url) {
                    return Err(MiniError::forbidden("Desktop rehearsals can open only fixture pages."));
                }
                let t0 = page_perf_enabled().then(Instant::now);
                let c = self.child(&id)?;
                c.view.load_url(&url).map_err(to_mini)?;
                if let Some(t0) = t0 {
                    eprintln!("[MINI_PAGE_PERF] navigate id={id} load_call={}us url={url}", t0.elapsed().as_micros());
                }
                self.registry.set_loading(&id, true);
                self.page_sent(&id);
                self.mark_active(&id);
                Ok(json!({}))
            }
            NativeCmd::SetBounds { id, bounds, radius } => {
                self.place(&id, bounds)?;
                self.round_page(&id, PageCorners::bottom(radius));
                Ok(json!({}))
            }
            NativeCmd::SetMuted { id, muted } => {
                let c = self.children.get_mut(&id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
                c.apply_muted(muted)?;
                Ok(json!({ "ok": true, "muted": muted }))
            }
            NativeCmd::SetVisible { id, visible } => {
                // While its window is occluded a shown page stays hidden natively until the overlay closes.
                let native = visible && !self.hiding(&self.child(&id)?.window);
                if page_perf_enabled() {
                    eprintln!("[MINI_PAGE_PERF] set_visible id={id} visible={visible} native={native}");
                }
                self.child(&id)?.set_visible(native)?;
                self.registry.set_visible(&id, visible);
                if visible {
                    self.mark_active(&id);
                }
                Ok(json!({}))
            }
            NativeCmd::Front { id } => {
                self.page_to_front(&id)?;
                Ok(json!({}))
            }
            NativeCmd::Back { id } => {
                let view = &self.child(&id)?.view;
                let navigated = view.can_go_back().map_err(to_mini)?;
                if navigated {
                    view.go_back().map_err(to_mini)?;
                    self.page_sent(&id);
                }
                Ok(json!({ "navigated": navigated }))
            }
            NativeCmd::Forward { id } => {
                let view = &self.child(&id)?.view;
                let navigated = view.can_go_forward().map_err(to_mini)?;
                if navigated {
                    view.go_forward().map_err(to_mini)?;
                    self.page_sent(&id);
                }
                Ok(json!({ "navigated": navigated }))
            }
            NativeCmd::Reload { id } => {
                self.child(&id)?.view.reload().map_err(to_mini)?;
                self.page_sent(&id);
                Ok(json!({}))
            }
            NativeCmd::Stop { id } => {
                stop_loading(&self.child(&id)?.view)?;
                Ok(json!({}))
            }
            NativeCmd::Close { id } => {
                self.close(&id)?;
                Ok(json!({}))
            }
            NativeCmd::Zoom { id, factor } => {
                self.child(&id)?.view.zoom(factor).map_err(to_mini)?;
                Ok(json!({}))
            }
            NativeCmd::Inspect { id, mode, point } => {
                inspect_view(self.child(&id)?, mode.as_deref(), point)?;
                Ok(json!({}))
            }
            NativeCmd::SetDeveloperMode { enabled: true } if !self.desktop_services => {
                Err(MiniError::forbidden("Developer tools are unavailable in a hidden desktop rehearsal."))
            }
            NativeCmd::SetDeveloperMode { enabled } => {
                self.set_developer_mode(enabled);
                Ok(json!({}))
            }
            NativeCmd::OpenInspectorWindow { .. } => Err(MiniError::internal("the inspector window is opened by the event loop")),
            NativeCmd::Eval { .. }
            | NativeCmd::Find { .. }
            | NativeCmd::Fill { .. }
            | NativeCmd::Capture { .. }
            | NativeCmd::Print { .. }
            | NativeCmd::Agent { .. }
            | NativeCmd::Frames { .. }
            | NativeCmd::Answer(_)
            | NativeCmd::Hold { .. }
            | NativeCmd::PickFiles { .. }
            | NativeCmd::NativeInput { .. }
            | NativeCmd::SetStorePolicy { .. }
            | NativeCmd::SetBlocked { .. }
            | NativeCmd::CookiesExport { .. }
            | NativeCmd::SiteData { .. }
            | NativeCmd::ClearStore { .. }
            | NativeCmd::CookiesImport { .. } => Err(MiniError::internal("deferred command in the synchronous path")),
        }
    }

    /// Round the page's corners (their radius in shell CSS pixels, scaled by the shell zoom like the bounds).
    /// macOS only: Windows and Linux pages stay square and ignore it.
    #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
    fn round_page(&mut self, id: &str, corners: PageCorners) {
        #[cfg(target_os = "macos")]
        {
            let zoom = self.children.get(id).and_then(|c| self.windows.get(&c.window)).map_or(1.0, |w| w.viewport.zoom);
            let scaled = corners.scaled(zoom);
            if let Some(c) = self.children.get_mut(id) {
                if c.last_corners == Some(scaled) {
                    return;
                }
                c.last_corners = Some(scaled);
                if let Some(layer) = c.container.layer() {
                    crate::macos::round_layer(&layer, scaled);
                }
            }
        }
    }

    /// Put a page where the app asked (`bounds` in shell CSS pixels): shell zoom and top inset, then whole
    /// device pixels, then (macOS) AppKit's bottom-left origin. See [`crate::geometry`].
    pub(super) fn place(&mut self, id: &str, bounds: Bounds) -> MiniResult<()> {
        let win = self.children.get(id).map(|c| c.window.clone()).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        let w = self.windows.get(&win).ok_or_else(|| MiniError::not_found("That page's window was closed."))?;
        let scale = w.window.scale_factor();
        let win_height = w.window.inner_size().to_logical::<f64>(scale).height;
        let target = geometry::snap(w.viewport.to_window(bounds), scale);
        let hiding = w.occlusion.hiding().then(|| w.occlusion.generation()).flatten();
        let c = self.children.get_mut(id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        let prev_bounds = c.bounds;
        c.bounds = bounds;
        let height_changed = cfg!(target_os = "macos") && (c.last_window_height - win_height).abs() >= 0.01;
        let unchanged = c.last_target == Some(target) && !height_changed;
        if !unchanged {
            c.last_target = Some(target);
            c.last_window_height = win_height;
            #[cfg(target_os = "macos")]
            {
                c.container.place(&c.view.webview(), target);
            }
            #[cfg(target_os = "linux")]
            {
                let gw = c.view.webview();
                place_gtk(&self.windows[&win].layer, id, &gw, target);
            }
            #[cfg(windows)]
            {
                let _ = c.view.set_bounds(target.to_rect());
            }
        }
        if let Some(seq) = hiding {
            if !unchanged || prev_bounds != bounds {
                // Keep the picture where the page would be, once per event-loop pass however often the page moved.
                let mv = json!({ "seq": seq, "id": id, "x": bounds.x, "y": bounds.y, "w": bounds.w, "h": bounds.h });
                self.occlusion_moves.entry(win).or_default().insert(id.to_string(), mv);
            }
        }
        Ok(())
    }

    /// Put a page above the other pages of its window. A lifted shell stays above them all.
    fn page_to_front(&self, id: &str) -> MiniResult<()> {
        let c = self.child(id)?;
        #[cfg(target_os = "macos")]
        crate::lift::page_to_front(c.container.view());
        #[cfg(target_os = "linux")]
        if let Some(w) = self.windows.get(&c.window) {
            w.layer.overlay.reorder_overlay(&c.view.webview(), -1);
        }
        #[cfg(windows)]
        crate::win::to_front(&c.view.controller());
        Ok(())
    }

    /// Direct IPC fast-path for `webview.bounds`: verifies that `view_instance` owns `id` in `win`, then places
    /// the native container and updates its corners on the main thread with zero HTTP overhead.
    pub fn place_from_ipc(&mut self, win: &str, id: &str, view_instance: &str, bounds: Bounds, corners: Option<PageCorners>) {
        if !self.registry.owns_in_window(id, view_instance, win) {
            return;
        }
        let _ = self.place(id, bounds);
        if let Some(corners) = corners {
            self.round_page(id, corners);
        }
    }

    /// Slide all native pages in `win` horizontally via CoreAnimation GPU transform (zero WKWebView resize/reflow).
    #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
    pub fn slide_pages_in_window(&mut self, win: &str, from_x: f64, to_x: f64, duration_ms: f64, hold: bool) {
        #[cfg(target_os = "macos")]
        {
            let zoom = self.windows.get(win).map_or(1.0, |w| w.viewport.zoom);
            let zoom = if zoom.is_finite() && zoom > 0.0 { zoom } else { 1.0 };
            let fdx = from_x * zoom;
            let tdx = to_x * zoom;
            for (id, c) in &self.children {
                // A live piece in the sidebar goes with the sidebar, not with the pages beside it.
                if c.window == win && !piece::in_sidebar(&self.registry, id) {
                    c.container.animate_slide_x(fdx, tdx, duration_ms, hold);
                }
            }
        }
    }

    /// Tell each shell where its hidden pages moved since the last pass, in one script per window. A move made
    /// under an older occlusion generation is ignored by the shell (it checks `seq`). A lifted shell's mask and hit
    /// region follow its pages instead (moved, opened, closed, shown or hidden this pass; unchanged geometry is a
    /// no-op).
    pub fn flush_occlusion_moves(&mut self) {
        for (win, moves) in std::mem::take(&mut self.occlusion_moves) {
            let moves: Vec<Value> = moves.into_values().collect();
            self.run_in_shell_of(&win, &scripts::occlusion_moves_script(&moves));
        }
        let lifted: Vec<String> = self.windows.iter().filter(|(_, w)| w.occlusion.lifted()).map(|(id, _)| id.clone()).collect();
        for win in lifted {
            self.refresh_lift(&win);
        }
    }

    /// Close every native page owned by a shell view instance that just closed.
    pub fn close_pages_for_instance(&mut self, view_instance: &str) {
        for id in self.registry.ids_for_instance(view_instance) {
            let _ = self.close(&id);
        }
    }

    /// Close every native page of an app the person stopped, whatever view instance owns it.
    pub fn close_pages_for_app(&mut self, app_id: &str) {
        for id in self.registry.ids_for(app_id, None) {
            let _ = self.close(&id);
        }
    }

    pub(super) fn close(&mut self, id: &str) -> MiniResult<()> {
        self.close_inspectors_for_page(id);
        // Whatever the page was waiting for is answered (dismissed, denied, cancelled) before it goes.
        self.shared.drop_page(id);
        let removed = self.children.remove(id);
        let win = removed.as_ref().map(|c| c.window.clone());
        #[cfg(target_os = "linux")]
        crate::auto_gtk::forget_blocked(id);
        #[cfg(target_os = "linux")]
        if let Some(w) = win.as_ref().and_then(|w| self.windows.get(w)) {
            w.layer.positions.borrow_mut().remove(id);
        }
        if let Some(w) = win.as_ref().and_then(|w| self.windows.get_mut(w)) {
            let fx = w.occlusion.forget(id, Instant::now());
            self.apply(win.as_deref().unwrap_or(MAIN_WINDOW), fx);
        }
        let entry = self.registry.remove(id);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, v| v != id);
        // Dropping the WebView destroys it (removes it from the window).
        #[cfg(target_os = "linux")]
        if let Some(c) = removed {
            crate::auto_gtk::let_go(c.view);
        }
        #[cfg(not(target_os = "linux"))]
        drop(removed);
        if let Some(e) = entry {
            Emitter { sink: self.sink.clone(), app_id: e.app_id, id: id.to_string() }.emit("closed", Value::Null);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn create(&mut self, id: &str, app_id: &str, win: &str, url: &str, bounds: Bounds, store: Store, visible: bool, third_party: Option<CookiePolicy>, start_ground: Option<&str>, start_hold: &[String], stay_out: Option<StayOut>, way_out: Option<u16>, page_menu: bool) -> MiniResult<()> {
        // The capability removes the registry entry when it gave up waiting; then there is nothing to build.
        if !self.registry.contains(id) {
            return Err(MiniError::new(ErrorCode::Conflict, "The page was cancelled before it opened."));
        }
        store_supported(store)?;
        let em = Emitter { sink: self.sink.clone(), app_id: app_id.to_string(), id: id.to_string() };
        let reg = self.registry.clone();
        let shared = self.shared.clone();
        let active = self.active.clone();
        let downloads = self.downloads.clone();
        // The window the page goes into (it may have closed since the capability routed the call).
        let Some(w) = self.windows.get(win) else {
            return Err(MiniError::not_found("That window was closed."));
        };
        let window = w.window.clone();
        #[cfg(target_os = "linux")]
        let layer = w.layer.clone();
        let fixture_origin = (!self.desktop_services).then(|| self.environments.local.url.clone());
        if fixture_origin.as_deref().is_some_and(|origin| !crate::ops::allow_shell_navigation(origin, url)) {
            return Err(MiniError::forbidden("Desktop rehearsals can open only fixture pages."));
        }

        // The person's own Browser pages listen for the run keys they moved; the agent's pages never hand Mini a key.
        let keys = shared.page_keys(win);
        let keys_event = (app_id == mini_contract::app_ids::BROWSER && store != Store::Agent).then(|| format!("mini-keys-{}", &crate::ipc::new_nonce()[..16]));
        // While its window is occluded a new page starts hidden; it appears when the overlay closes.
        let perf_t0 = page_perf_enabled().then(Instant::now);
        let load_t0 = Arc::new(Mutex::new(Instant::now()));
        let shown = visible && !w.occlusion.hiding();
        let first = geometry::snap(w.viewport.to_window(bounds), window.scale_factor());
        #[cfg(target_os = "macos")]
        let container = crate::macos::mount_page_container(&window, first, shown)
            .ok_or_else(|| MiniError::internal("Could not find the native page container."))?;
        #[cfg(target_os = "macos")]
        let first = Bounds { x: 0.0, y: 0.0, ..first };
        // WebKitGTK says "finished" for a load that another one replaced, with the new one's address: only the view knows that the new
        // one is still on its way.
        #[cfg(target_os = "linux")]
        let made: Rc<std::cell::OnceCell<gtk::glib::WeakRef<webkit2gtk::WebView>>> = Rc::default();
        // The builder borrows `self.contexts` (Linux); everything else is a clone or a disjoint field.
        // Do NOT pass `.with_url(url)` here: load the URL only after Desktop mode, exact bounds,
        // WebKitGTK cache/DNS/GPU settings, delegates, and content rules are installed.
        let builder = builder_for(&mut self.contexts, if self.desktop_services { store } else { Store::Private })
            .with_bounds(first.to_rect())
            .with_visible(shown)
            .with_focused(false)
            .with_accept_first_mouse(true)
            .with_back_forward_navigation_gestures(true)
            .with_navigation_handler({
                let (reg, id) = (reg.clone(), id.to_string());
                move |url| {
                    // Asked before a redirect and a frame's address too. The page stays on the document it has.
                    if let Some(rule) = &stay_out {
                        let why = rule.refuses(&url);
                        reg.note_set_out(&id, crate::ops::host_of(&url), why);
                        if why.is_some() {
                            return false;
                        }
                    }
                    fixture_origin.as_deref().map_or_else(|| allow_child_navigation(&url), |origin| crate::ops::allow_shell_navigation(origin, &url))
                }
            })
            .with_on_page_load_handler({
                let (em, reg, active, id, load_t0) = (em.clone(), reg.clone(), active.clone(), id.to_string(), load_t0.clone());
                let (keys, shared, window, notify) = (keys_event.is_some().then(|| keys.clone()), shared.clone(), win.to_string(), self.notify.clone());
                #[cfg(target_os = "linux")]
                let made = made.clone();
                move |event, url| match event {
                    PageLoadEvent::Started => {
                        if page_perf_enabled() {
                            let mut t = load_t0.lock().unwrap_or_else(|e| e.into_inner());
                            let since_prev = t.elapsed().as_millis();
                            *t = Instant::now();
                            eprintln!("[MINI_PAGE_PERF] load_started id={id} since_create_or_prev={since_prev}ms url={url}");
                        }
                        active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.clone());
                        reg.set_loading(&id, true);
                        // X-ray: requests from here on belong to the new document.
                        reg.with_logs(&id, |l| l.page_started(&url));
                        if reg.set_url(&id, &url) {
                            em.emit("navigated", json!({ "url": url }));
                        }
                        em.emit("loading", json!({ "url": url }));
                    }
                    #[cfg(target_os = "linux")]
                    PageLoadEvent::Finished if made.get().and_then(|w| w.upgrade()).is_some_and(|w| webkit2gtk::WebViewExt::is_loading(&w)) => {}
                    PageLoadEvent::Finished => {
                        if page_perf_enabled() {
                            let dt = load_t0.lock().unwrap_or_else(|e| e.into_inner()).elapsed().as_millis();
                            eprintln!("[MINI_PAGE_PERF] load_finished id={id} elapsed={dt}ms url={url}");
                        }
                        reg.set_loading(&id, false);
                        if reg.set_url(&id, &url) {
                            em.emit("navigated", json!({ "url": url }));
                        }
                        let title = reg.get(&id).map(|e| e.title).unwrap_or_default();
                        em.emit("loaded", json!({ "url": url, "title": title }));
                        if keys.as_ref().is_some_and(|made_with| shared.page_keys(&window) != *made_with) {
                            notify(NativeNote::PageKeysStale { page: id.clone() });
                        }
                    }
                }
            })
            .with_document_title_changed_handler({
                let (em, reg, id) = (em.clone(), reg.clone(), id.to_string());
                move |title| {
                    if reg.set_title(&id, &title) {
                        em.emit("title", json!({ "title": title }));
                    }
                }
            })
            .with_new_window_req_handler({
                let em = em.clone();
                move |url, _features| {
                    // A popup becomes a new tab in the Browser app; never a stray native window.
                    if matches!(scheme_of(&url).as_deref(), Some("http") | Some("https")) {
                        em.emit("newWindow", json!({ "url": url }));
                    }
                    NewWindowResponse::Deny
                }
            });

        // A hidden page's private context is its own, so its way out is no other page's (`way_out.rs`).
        #[cfg(target_os = "linux")]
        let builder = match way_out {
            Some(port) => builder.with_proxy_config(wry::ProxyConfig::Socks5(wry::ProxyEndpoint { host: "127.0.0.1".into(), port: port.to_string() })),
            None => builder,
        };
        #[cfg(not(target_os = "linux"))]
        let _ = way_out;

        // macOS ends a background page's web content process to take its memory back (and one can crash, everywhere). Without a
        // word the page stays a blank rectangle, or a picture that answers nothing; `loadError` lets the Browser show its note with a
        // way to reload.
        let ended = {
            let (em, reg, id) = (em.clone(), reg.clone(), id.to_string());
            move || {
                reg.set_loading(&id, false);
                em.emit("loadError", json!({ "crashed": true, "reason": "crashed", "error": "This page stopped. Reload to bring it back." }));
            }
        };
        #[cfg(target_os = "macos")]
        let builder = builder.with_on_web_content_process_terminate_handler(ended);

        // Whole pages the person reads and uses, in the Browser and on a board in Canvas: they get what a browser's page gets.
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let whole_page = app_id == mini_contract::app_ids::BROWSER || app_id == mini_contract::app_ids::CANVAS;
        #[cfg(target_os = "macos")]
        let builder = if whole_page {
            builder.with_user_agent(SAFARI_USER_AGENT).with_initialization_script_for_main_only(SAFARI_NAVIGATOR, false)
        } else {
            builder
        };

        let builder = match downloads {
            Some(dir) => with_download_hooks(builder, store, &em, dir, &mut self.download_hook_stores, &reg, &self.sink, &active),
            None => builder,
        };

        // Console (and, where the engine has no network feed of its own, network) hooks run only in the main
        // frame; subframes get only the ~350-byte press forwarder (plus page-peek in Browser tabs) so WebKit
        // never parses 14.5 KB of dead JS per iframe.
        let nonce = crate::ipc::new_nonce();
        let mut main_hooks = automation::hooks_script(&nonce, !Os::current().is_windows(), !crate::autostate::NETWORK_COMPLETE);
        if page_perf_enabled() {
            main_hooks.push_str(&page_perf_script(&nonce));
        }
        if let Some(ground) = start_ground {
            main_hooks.push_str(&crate::scripts::dark_start_script(ground));
        }
        if !start_hold.is_empty() {
            main_hooks.push_str(&crate::scripts::hold_start_script(start_hold));
        }
        let mut frame_hooks = automation::subframe_press_script(&nonce);
        if let Some(event) = &keys_event {
            let peek = include_str!("../../../../assets/automation/page-peek.js");
            let peek = peek.replace("__MINI_BROWSER_KEYS__", if cfg!(target_os = "macos") { "false" } else { "true" });
            let peek = peek.replace("__MINI_NONCE__", &nonce).replace("__MINI_PAGE_KEYS__", &crate::scripts::page_keys_json(&keys));
            frame_hooks.push_str(&peek.replace("'__MINI_PAGE_KEYS_EVENT__'", &crate::scripts::js_string(event)));
        }
        let on_hook = {
            let (page, notify, registry) = (id.to_string(), self.notify.clone(), reg.clone());
            let shared = shared.clone();
            move |body: &str| {
                if page_perf_enabled() && body.contains(r#","perf":{"#) {
                    if let Ok(v) = serde_json::from_str::<Value>(body) {
                        if v.get("n").and_then(Value::as_str) == Some(nonce.as_str()) {
                            eprintln!("[MINI_PAGE_PERF] browser_timing id={page} {}", v["perf"]);
                            return;
                        }
                    }
                }
                let outcome = shared.hook_outcome(&page, body, &nonce);
                if outcome.pressed {
                    if let Some(owner) = registry.get(&page).filter(|e| e.visible) {
                        notify(NativeNote::PagePress { page: page.clone(), owner_gen: owner.owner_gen });
                    }
                }
                // A shell shortcut, a recent-tabs step or a run key pressed in the page: the shell of its window acts on it.
                let key = outcome.shell_key.map(|k| crate::autoshared::ShellCall { window: k.window, script: crate::scripts::shell_key_script(k.combo) });
                if let Some(call) = key.or(outcome.shell_call) {
                    notify(NativeNote::PageShell { window: call.window, script: call.script });
                }
            }
        };
        #[cfg(windows)]
        let frame_hook = Rc::new(on_hook.clone());
        let builder = builder
            .with_initialization_script_for_main_only(main_hooks, true)
            .with_initialization_script_for_main_only(frame_hooks, false)
            .with_ipc_handler(move |req| on_hook(req.body()));

        #[cfg(target_os = "macos")]
        let view = builder.build_as_child(&container);
        #[cfg(windows)]
        let view = builder.build_as_child(&*window);
        #[cfg(target_os = "linux")]
        let view = build_overlay_child(builder, &layer, id, first, shown);
        #[cfg(target_os = "linux")]
        let _ = &window;
        #[cfg(not(target_os = "linux"))]
        let _ = page_menu;
        let view = view.map_err(|e| MiniError::internal(format!("Could not open the page: {e}")))?;
        #[cfg(target_os = "linux")]
        let _ = made.set(gtk::glib::clone::Downgrade::downgrade(&view.webview()));
        #[cfg(target_os = "linux")]
        crate::auto_gtk::on_process_ended(&view, ended);
        #[cfg(windows)]
        crate::auto_win::on_process_ended(&view, ended);
        #[cfg(target_os = "linux")]
        if store == Store::Agent {
            crate::gtk_window::full_screen_key(&view);
        }
        #[cfg(target_os = "linux")]
        crate::gtk_window::page_menu(&view, page_menu.then(|| {
            let (shared, page) = (shared.clone(), id.to_string());
            Box::new(move |asked: Value| if let Some(em) = shared.emitter(&page) { em.emit("contextMenu", asked) }) as Box<dyn Fn(Value)>
        }));
        let perf_after_build = perf_t0.map(|_| Instant::now());
        #[cfg(windows)]
        if let Err(error) = observe_frame_messages(&view, frame_hook) {
            tracing::warn!(%error, "Could not observe presses in embedded frames");
        }
        #[cfg(target_os = "macos")]
        if whole_page {
            crate::macos::configure_browser_page(&view.webview(), SAFARI_USER_AGENT);
        }
        #[cfg(target_os = "macos")]
        container.fit(&view.webview());
        // A page that did not open (no internet, no such address): the Browser and Canvas say so in their own words, with Try again, over
        // WebKit's own error text. Another app's page keeps WebKit's, since that app may not say anything itself.
        #[cfg(target_os = "linux")]
        if whole_page {
            let (em, reg, id) = (em.clone(), reg.clone(), id.to_string());
            crate::auto_gtk::on_not_opened(&view, move |url, error| {
                reg.set_loading(&id, false);
                em.emit("loadError", json!({ "url": url, "error": error }));
            });
        }
        // Prompts, permissions, logins, file choosers and the network log; then the cookie policy.
        #[allow(clippy::let_unit_value)]
        let auto = attach_automation(&view, &shared, id);
        if let Some(p) = third_party {
            if store != Store::Private {
                shared.set_policy(store, p);
            }
        }
        set_view_devtools(&view, self.developer_mode);
        let child = Child {
            view,
            #[cfg(target_os = "macos")]
            container,
            auto,
            window: win.to_string(),
            store,
            keys_event,
            bounds,
            last_target: None,
            last_window_height: 0.0,
            last_corners: None,
            last_native_visible: std::cell::Cell::new(Some(shown)),
            watch: Default::default(),
        };
        apply_policy(&child, third_party.unwrap_or_else(|| shared.policy(store)), Box::new(|_| {}));
        self.children.insert(id.to_string(), child);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.to_string());
        // wry rounds the first frame to whole points (pixels); put it exactly where `place` would.
        #[cfg(any(target_os = "macos", windows))]
        self.place(id, bounds)?;
        let perf_after_cfg = perf_t0.map(|_| Instant::now());
        // Load the URL only now that Desktop mode, exact bounds, cache/DNS/GPU settings, delegates,
        // and content rules are all active.
        if !url.is_empty() {
            self.children[id].view.load_url(url).map_err(to_mini)?;
            self.page_sent(id);
        }
        if let (Some(t0), Some(tb), Some(tc)) = (perf_t0, perf_after_build, perf_after_cfg) {
            let now = Instant::now();
            eprintln!(
                "[MINI_PAGE_PERF] create id={id} build={}us cfg={}us load_call={}us total={}us visible={shown} url={url}",
                tb.duration_since(t0).as_micros(),
                tc.duration_since(tb).as_micros(),
                now.duration_since(tc).as_micros(),
                now.duration_since(t0).as_micros(),
            );
        }
        Ok(())
    }
}

fn page_perf_enabled() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("MINI_PAGE_PERF").is_ok_and(|v| v == "1"))
}

fn page_perf_script(nonce: &str) -> String {
    const JS: &str = r#"
(()=>{if(window!==window.top||!window.ipc||typeof window.ipc.postMessage!=='function')return;
var post=window.ipc.postMessage.bind(window.ipc);
window.addEventListener('load',function(){setTimeout(function(){try{
var nav=performance.getEntriesByType('navigation')[0];
var paints={};performance.getEntriesByType('paint').forEach(function(p){paints[p.name]=Math.round(p.startTime);});
var res=performance.getEntriesByType('resource');
var protos={},kb=0;
res.forEach(function(r){var p=r.nextHopProtocol||'unknown';protos[p]=(protos[p]||0)+1;kb+=(r.transferSize||0);});
var slow=res.slice().sort(function(a,b){return b.duration-a.duration;}).slice(0,5).map(function(r){
  var h='';try{h=new URL(r.name).host+new URL(r.name).pathname.slice(0,32);}catch(_){h=String(r.name).slice(0,40);}
  return {u:h,t:r.initiatorType,ms:Math.round(r.duration),wait:Math.round(r.responseStart-r.startTime),dl:Math.round(r.responseEnd-r.responseStart),kb:Math.round((r.transferSize||0)/1024),p:r.nextHopProtocol||''};
});
var out={
  url:location.href,
  proto:nav?nav.nextHopProtocol:'',
  redirect:nav?Math.round(nav.redirectEnd-nav.redirectStart):0,
  dns:nav?Math.round(nav.domainLookupEnd-nav.domainLookupStart):0,
  tcp:nav?Math.round(nav.connectEnd-nav.connectStart):0,
  tls:nav&&nav.secureConnectionStart>0?Math.round(nav.connectEnd-nav.secureConnectionStart):0,
  ttfb:nav?Math.round(nav.responseStart-nav.requestStart):0,
  dl:nav?Math.round(nav.responseEnd-nav.responseStart):0,
  domInteractive:nav?Math.round(nav.domInteractive-nav.fetchStart):0,
  domComplete:nav?Math.round(nav.domComplete-nav.fetchStart):0,
  loadMs:nav?Math.round(nav.loadEventEnd-nav.fetchStart):0,
  paints:paints,
  resCount:res.length,
  transferKB:Math.round(kb/1024),
  protos:protos,
  slowest:slow
};
post(JSON.stringify({n:'__MINI_NONCE__',perf:out}));
}catch(_){}},50);},{once:true,passive:true});})();
"#;
    JS.replace("__MINI_NONCE__", nonce)
}

/// WebView2 delivers iframe IPC to the individual frame, separately from wry's main-frame handler.
#[cfg(windows)]
fn observe_frame_messages(view: &WebView, on_message: Rc<dyn Fn(&str)>) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Frame2, ICoreWebView2Frame7, ICoreWebView2FrameCreatedEventArgs, ICoreWebView2_4};
    use webview2_com::{FrameChildFrameCreatedEventHandler, FrameCreatedEventHandler, FrameWebMessageReceivedEventHandler};
    use windows::core::Interface;

    fn attach(args: Option<ICoreWebView2FrameCreatedEventArgs>, on_message: Rc<dyn Fn(&str)>) -> windows::core::Result<()> {
        let Some(args) = args else { return Ok(()) };
        // SAFETY: these COM callbacks run on the WebView UI thread. Each frame owns its subscriptions.
        unsafe {
            let frame = args.Frame()?;
            let receive = on_message.clone();
            let messages = FrameWebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut value = windows::core::PWSTR::null();
                    if args.TryGetWebMessageAsString(&mut value).is_ok() {
                        receive(&webview2_com::take_pwstr(value));
                    }
                }
                Ok(())
            }));
            let mut token = 0;
            frame.cast::<ICoreWebView2Frame2>()?.add_WebMessageReceived(&messages, &mut token)?;
            if let Ok(parent) = frame.cast::<ICoreWebView2Frame7>() {
                let children = FrameChildFrameCreatedEventHandler::create(Box::new(move |_, args| attach(args, on_message.clone())));
                parent.add_FrameCreated(&children, &mut token)?;
            }
        }
        Ok(())
    }

    let frames = FrameCreatedEventHandler::create(Box::new(move |_, args| attach(args, on_message.clone())));
    let mut token = 0;
    // SAFETY: the WebView retains the callback for its lifetime on the UI thread.
    unsafe { view.webview().cast::<ICoreWebView2_4>()?.add_FrameCreated(&frames, &mut token) }
}

/// Position an overlay child exactly (see [`Layer`]): the rect is handed to `get-child-position`.
#[cfg(target_os = "linux")]
fn place_gtk(layer: &Layer, id: &str, widget: &impl IsA<gtk::Widget>, b: Bounds) {
    let (x, y, w, h) = b.to_px();
    layer.positions.borrow_mut().insert(id.to_string(), gtk::gdk::Rectangle::new(x.clamp(-32_000, 32_000), y.clamp(-32_000, 32_000), w, h));
    widget.queue_resize();
    layer.overlay.queue_resize();
}

/// Download handling. macOS: one delegate per webview, so the page is known. Linux: WebKit connects
/// the hook to the shared context, so a second hook would double every event; register one per store
/// and attribute the download to the page that was active last. Private pages have their own context.
/// `store` in an event is for the host alone (`mini_host::engines::kept_downloads`), which takes it out.
#[allow(clippy::too_many_arguments, unused_variables)]
fn with_download_hooks<'a>(
    builder: WebViewBuilder<'a>,
    store: Store,
    own: &Emitter,
    downloads: PathBuf,
    registered: &mut HashSet<Store>,
    registry: &Registry,
    sink: &Arc<dyn EventSink>,
    active: &ActiveMap,
) -> WebViewBuilder<'a> {
    // Who gets the event: this page, or (shared Linux context) whichever page of the store was active last.
    let shared = Os::current().is_linux() && store != Store::Private;
    if shared && !registered.insert(store) {
        return builder;
    }
    let target = {
        let (own, registry, sink, active) = (own.clone(), registry.clone(), sink.clone(), active.clone());
        Arc::new(move || -> Option<Emitter> {
            if !shared {
                return Some(own.clone());
            }
            let id = active.lock().unwrap_or_else(|e| e.into_inner()).get(&store).cloned()?;
            let entry = registry.get(&id)?;
            Some(Emitter { sink: sink.clone(), app_id: entry.app_id, id })
        })
    };
    let on_start = {
        let target = target.clone();
        move |url: String, path: &mut PathBuf| {
            let cleaned = hides_characters(path);
            *path = download_path(&downloads, path);
            if let Some(em) = target() {
                let filename = path.file_name().map(|n| n.to_string_lossy().to_string());
                let mut event = json!({ "state": "started", "url": url, "path": path.to_string_lossy(), "filename": filename, "store": store.as_str() });
                // The name saved has no hidden characters; the row says the page's suggestion had some.
                if cleaned {
                    event["nameCleaned"] = json!(true);
                }
                em.emit("download", event);
            }
            true
        }
    };
    builder.with_download_started_handler(on_start).with_download_completed_handler(move |url, path, ok| {
        if let Some(em) = target() {
            em.emit(
                "download",
                json!({ "state": if ok { "completed" } else { "failed" }, "url": url, "path": path.map(|p| p.to_string_lossy().to_string()), "store": store.as_str() }),
            );
        }
    })
}

/// wry puts a GtkFixed child at a size request; we want an overlay child, so build into a scratch box
/// and move the widget over.
#[cfg(target_os = "linux")]
fn build_overlay_child(builder: WebViewBuilder<'_>, layer: &Layer, id: &str, bounds: Bounds, visible: bool) -> wry::Result<WebView> {
    let scratch = gtk::Box::new(gtk::Orientation::Vertical, 0);
    let view = builder.build_gtk(&scratch)?;
    crate::gtk_compositing::guard(&view);
    crate::gtk_window::free_when_closed(&view);
    crate::gtk_window::enable_spell_checking(&view);
    let gw = view.webview();
    scratch.remove(&gw);
    gw.set_widget_name(id);
    // FILL: the widget takes exactly the rect `get-child-position` gives it (START would shrink it to its
    // natural size inside that rect).
    gw.set_halign(gtk::Align::Fill);
    gw.set_valign(gtk::Align::Fill);
    place_gtk(layer, id, &gw, bounds);
    layer.overlay.add_overlay(&gw);
    view.set_visible(visible)?;
    Ok(view)
}

/// The page's committed URL, without wry's `unwrap` on a missing URL (macOS panics before the first load).
pub(super) fn current_url(view: &WebView) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let wk = view.webview();
        let url = unsafe { wk.URL() }?;
        let s = url.absoluteString()?;
        Some(s.to_string())
    }
    #[cfg(any(target_os = "linux", windows))]
    {
        view.url().ok()
    }
}

/// Whether the web view is loading, from the moment it is sent somewhere. WebView2 does not say.
fn is_loading(view: &WebView) -> Option<bool> {
    #[cfg(target_os = "macos")]
    return Some(unsafe { view.webview().isLoading() });
    #[cfg(target_os = "linux")]
    return Some(webkit2gtk::WebViewExt::is_loading(&view.webview()));
    #[cfg(windows)]
    {
        let _ = view;
        None
    }
}

/// Stop the load itself. `window.stop()` in the page is not enough: a page that is still waiting for its first site has no document
/// to run it in, and the new document of a site that has not answered is not the one that would run it.
fn stop_loading(view: &WebView) -> MiniResult<()> {
    #[cfg(target_os = "macos")]
    unsafe {
        view.webview().stopLoading();
    }
    #[cfg(target_os = "linux")]
    webkit2gtk::WebViewExt::stop_loading(&view.webview());
    #[cfg(windows)]
    unsafe { view.webview().Stop() }.map_err(|e| MiniError::internal(format!("Could not stop the page: {e}")))?;
    Ok(())
}

/// In-page search. macOS 11+: `WKWebView.findString`. Otherwise `window.find`.
fn find(view: &WebView, text: &str, backwards: bool, slot: ReplySlot) -> MiniResult<()> {
    #[cfg(target_os = "macos")]
    {
        if mac_find(view, text, backwards, slot.clone()) {
            return Ok(());
        }
    }
    view.evaluate_script_with_callback(&scripts::find_script(text, backwards), move |raw| {
        if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let r = scripts::parse_eval_reply(&raw).map(|v| json!({ "found": v.get("result").and_then(|b| b.as_bool()).unwrap_or(false) }));
            let _ = tx.send(r);
        }
    })
    .map_err(to_mini)
}

#[cfg(target_os = "macos")]
fn mac_find(view: &WebView, text: &str, backwards: bool, slot: ReplySlot) -> bool {
    use block2::RcBlock;
    use objc2::sel;
    use objc2_foundation::{MainThreadMarker, NSObjectProtocol, NSString};
    use objc2_web_kit::{WKFindConfiguration, WKFindResult};
    use std::ptr::NonNull;

    let Some(mtm) = MainThreadMarker::new() else { return false };
    let wk = view.webview();
    // `findString:withConfiguration:completionHandler:` exists since macOS 11.
    if !wk.respondsToSelector(sel!(findString:withConfiguration:completionHandler:)) {
        return false;
    }
    unsafe {
        let config = WKFindConfiguration::new(mtm);
        config.setBackwards(backwards);
        config.setCaseSensitive(false);
        config.setWraps(true);
        let handler = RcBlock::new(move |result: NonNull<WKFindResult>| {
            let found = result.as_ref().matchFound();
            if let Some(tx) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(Ok(json!({ "found": found })));
            }
        });
        wk.findString_withConfiguration_completionHandler(&NSString::from_str(text), Some(&config), &handler);
    }
    true
}
