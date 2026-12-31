//! Developer tools, page focus and inspector windows.
use super::*;

/// Load the engine's inspector page. WebKitGTK starts its modules in the wrong order, so on Linux a page of Mini's own takes that address
/// first and loads them one by one (`inspector-start.html`).
fn show_inspector(view: &WebView, url: &str) -> wry::Result<()> {
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt as _;
        use wry::WebViewExtUnix as _;
        view.webview().load_html(include_str!("../../../../assets/automation/inspector-start.html"), Some(url));
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    view.load_url(url)
}

impl Native {
    pub fn is_inspector(&self, id: &str) -> bool {
        self.inspectors.contains_key(id)
    }

    /// The menu accelerator reaches us even when the shell is not the native first responder.
    pub fn inspect_focused(&self) {
        let Some((id, _)) = self.windows.iter().find(|(_, w)| w.window.is_focused()) else { return };
        if self.developer_mode {
            #[cfg(target_os = "macos")]
            if let Some(child) = self.children.values().find(|c| c.window == *id && crate::macos::has_keyboard_focus(&c.view.webview())) {
                if let Err(error) = inspect_view(child, None, None) { tracing::warn!(%error, "Could not inspect the focused page"); }
                return;
            }
        }
        self.run_in_shell_of(id, &scripts::shell_command_script("browser.inspect"));
    }

    pub fn focus_shell_of(&self, win: &str) {
        #[cfg(target_os = "macos")]
        if let Some(w) = self.windows.get(win) {
            crate::macos::focus_webview(&w.main.webview());
        }
        #[cfg(not(target_os = "macos"))]
        let _ = win;
    }

    /// Show the engine's inspector page in its own window (`devtools.window`, from the host only). The address was
    /// validated by the capability; it is checked again here because this is what loads it.
    pub fn open_inspector(&mut self, target: &EventLoopWindowTarget<UserEvent>, url: &str, title: &str, page_id: Option<String>, origin_window: Option<String>) -> MiniResult<Value> {
        if !self.desktop_services {
            return Err(MiniError::forbidden("Inspector windows are unavailable in a hidden desktop rehearsal."));
        }
        let port = automation::validate_inspector_url(url)?;
        let origin_window = origin_window.or_else(|| self.windows.iter().find(|(_, w)| w.window.is_focused()).map(|(id, _)| id.clone()));
        if let Some(w) = self.inspectors.values_mut().find(|w| match &page_id {
            Some(page) => w.page_id.as_ref() == Some(page),
            None => w.url == url,
        }) {
            if w.url != url {
                let previous_port = w.allowed_port.swap(port, std::sync::atomic::Ordering::Relaxed);
                if let Err(error) = show_inspector(&w.view, url) {
                    w.allowed_port.store(previous_port, std::sync::atomic::Ordering::Relaxed);
                    return Err(to_mini(error));
                }
                w.url = url.to_string();
            }
            if w.title != title {
                w.window.set_title(title);
                w.title = title.to_string();
            }
            if let Some(origin) = origin_window { w.origin_window = origin; }
            w.window.set_minimized(false);
            Current::focus_os_window(&w.window);
            let _ = w.view.focus();
            return Ok(json!({}));
        }
        if self.inspectors.len() >= MAX_INSPECTORS {
            return Err(MiniError::new(ErrorCode::Conflict, "Too many inspectors are open. Close one and try again."));
        }
        let window = Rc::new(
            WindowBuilder::new()
                .with_title(title.to_string())
                .with_inner_size(LogicalSize::new(1100.0, 760.0))
                .with_min_inner_size(LogicalSize::new(480.0, 320.0))
                .build(target)
                .map_err(|e| MiniError::internal(format!("Mini could not open the inspector window: {e}")))?,
        );
        let size = window.inner_size().to_logical::<f64>(window.scale_factor());
        let full = Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };
        let allowed_port = Arc::new(std::sync::atomic::AtomicU16::new(port));
        let navigation_port = allowed_port.clone();
        let builder = WebViewBuilder::new()
            .with_incognito(true)
            .with_devtools(true)
            .with_bounds(full.to_rect())
            .with_clipboard(self.desktop_services)
            .with_accept_first_mouse(true)
            .with_navigation_handler(move |u| inspector_navigation_allowed(&u, navigation_port.load(std::sync::atomic::Ordering::Relaxed)))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny);
        let (view, layer) = Native::build_main(builder, &window).map_err(|e| MiniError::internal(format!("Mini could not open the inspector: {e}")))?;
        show_inspector(&view, url).map_err(to_mini)?;
        Current::focus_os_window(&window);
        let _ = view.focus();
        let id = format!("insp_{}", self.next_window);
        self.next_window += 1;
        self.by_tao.insert(window.id(), id.clone());
        self.inspectors.insert(id, InspWin { url: url.to_string(), title: title.to_string(), page_id, origin_window: origin_window.unwrap_or_else(|| MAIN_WINDOW.to_string()), allowed_port, view, layer, window });
        Ok(json!({}))
    }

    pub fn close_inspector(&mut self, id: &str) -> bool {
        let Some(w) = self.inspectors.remove(id) else { return false };
        self.by_tao.remove(&w.window.id());
        let restore_focus = w.window.is_focused();
        let origin = w.origin_window.clone();
        w.window.set_visible(false);
        drop(w);
        if restore_focus && !self.quitting {
            if let Some(origin) = self.windows.get(&origin).filter(|w| (origin != MAIN_WINDOW || self.main_visible()) && w.window.is_visible()) {
                focus_ctx(origin);
            } else if self.main_visible() {
                focus_ctx(&self.windows[MAIN_WINDOW]);
            } else if let Some(next) = self.primary().and_then(|p| self.windows.get(p)) {
                focus_ctx(next);
            }
        }
        true
    }

    pub(super) fn close_inspectors_for_page(&mut self, page_id: &str) -> usize {
        let ids: Vec<_> = self.inspectors.iter().filter(|(_, w)| w.page_id.as_deref() == Some(page_id)).map(|(id, _)| id.clone()).collect();
        for id in &ids { self.close_inspector(id); }
        ids.len()
    }

    /// Keep an inspector's view as large as its window (macOS and Windows child views do not follow by themselves).
    pub fn resize_inspector(&mut self, id: &str) {
        #[cfg(any(target_os = "macos", windows))]
        if let Some(w) = self.inspectors.get(id) {
            let size = w.window.inner_size().to_logical::<f64>(w.window.scale_factor());
            let _ = w.view.set_bounds(Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height }.to_rect());
        }
        #[cfg(target_os = "linux")]
        let _ = id;
    }

    /// Developer mode changed (`devtools.mode`): the shell views (and with them Mini's own app frames) and every page view
    /// get, or lose, the engine's own Inspect Element.
    pub(super) fn set_developer_mode(&mut self, enabled: bool) {
        self.developer_mode = enabled;
        for w in self.windows.values() {
            set_view_devtools(&w.main, enabled);
        }
        if let Some(p) = &self.palette {
            set_view_devtools(&p.view, enabled);
        }
        if let Some(m) = &self.menubar {
            set_view_devtools(&m.view, enabled);
        }
        if let Some(c) = &self.live_card {
            set_view_devtools(&c.view, enabled);
        }
        for c in self.children.values() {
            set_view_devtools(&c.view, enabled);
        }
        if !enabled {
            let open: Vec<String> = self.inspectors.keys().cloned().collect();
            for id in open {
                self.close_inspector(&id);
            }
        }
    }
}
