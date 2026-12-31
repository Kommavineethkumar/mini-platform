//! What every page of an app gets, whoever makes it: `create`, or a page that opens a window of its own (`popups.rs`).
use super::*;
#[cfg(windows)]
use super::pages::observe_frame_messages;
use super::pages::{page_perf_enabled, page_perf_script};

/// How a page starts, by the app's word in `create`.
#[derive(Default)]
pub(super) struct Start<'a> {
    pub stay_out: Option<StayOut>,
    pub ground: Option<&'a str>,
    pub hold: &'a [String],
}

/// What the parts of a page's work outside `Native` need: made in `create`, and kept by the page for the windows it opens.
#[derive(Clone)]
pub(super) struct PageMaker {
    pub app_id: String,
    /// The window the page goes into.
    pub win: String,
    pub store: Store,
    pub registry: Registry,
    pub shared: Rc<Shared>,
    pub active: ActiveMap,
    pub notify: Notify,
    pub sink: Arc<dyn EventSink>,
    /// The only place a desktop rehearsal's pages may go.
    pub fixture_origin: Option<String>,
    /// The app draws the right-click menu (`pageMenu`).
    pub page_menu: bool,
    pub developer_mode: bool,
    /// A window that a page opens keeps the page that opened it (`create {popups: true}`).
    #[cfg(target_os = "linux")]
    pub popups: Option<(super::popups::Newborns, Layer)>,
}

impl PageMaker {
    pub fn emitter(&self, id: &str) -> Emitter {
        Emitter { sink: self.sink.clone(), app_id: self.app_id.clone(), id: id.to_string() }
    }

    /// The person's own Browser pages listen for the run keys they moved; the agent's pages never hand Mini a key.
    pub fn keys_event(&self) -> Option<String> {
        (self.app_id == mini_contract::app_ids::BROWSER && self.store != Store::Agent).then(|| format!("mini-keys-{}", &crate::ipc::new_nonce()[..16]))
    }

    /// Dress `builder` as page `id`, have `place` build it, and connect the rest.
    pub fn build(&self, builder: WebViewBuilder<'_>, id: &str, keys_event: &Option<String>, start: Start<'_>, place: impl FnOnce(WebViewBuilder<'_>) -> wry::Result<WebView>) -> MiniResult<(WebView, AutoPage)> {
        let Start { stay_out, ground: start_ground, hold: start_hold } = start;
        let (em, reg, shared, store) = (self.emitter(id), self.registry.clone(), self.shared.clone(), self.store);
        let keys = shared.page_keys(&self.win);
        let load_t0 = Arc::new(Mutex::new(Instant::now()));
        // WebKitGTK says "finished" for a load that another one replaced, with the new one's address: only the view knows that the new
        // one is still on its way.
        #[cfg(target_os = "linux")]
        let made: Rc<std::cell::OnceCell<gtk::glib::WeakRef<webkit2gtk::WebView>>> = Rc::default();
        let builder = builder
            .with_navigation_handler({
                let (reg, id) = (reg.clone(), id.to_string());
                let fixture_origin = self.fixture_origin.clone();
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
                let (em, reg, active, id, load_t0) = (em.clone(), reg.clone(), self.active.clone(), id.to_string(), load_t0.clone());
                let (keys, shared, window, notify) = (keys_event.is_some().then(|| keys.clone()), shared.clone(), self.win.clone(), self.notify.clone());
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
            });

        #[cfg(not(target_os = "linux"))]
        let builder = builder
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
        let whole_page = self.app_id == mini_contract::app_ids::BROWSER || self.app_id == mini_contract::app_ids::CANVAS;
        #[cfg(target_os = "macos")]
        let builder = if whole_page {
            builder.with_user_agent(SAFARI_USER_AGENT).with_initialization_script_for_main_only(SAFARI_NAVIGATOR, false)
        } else {
            builder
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
        #[cfg(target_os = "linux")]
        let close_waits = crate::gtk_window::WaitingKey::default();
        let on_hook = {
            #[cfg(target_os = "linux")]
            let close_waits = close_waits.clone();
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
                    // The page handed the key on, so it is not stuck.
                    #[cfg(target_os = "linux")]
                    close_waits.set(None);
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

        let view = place(builder).map_err(|e| MiniError::internal(format!("Could not open the page: {e}")))?;
        #[cfg(target_os = "linux")]
        let _ = made.set(gtk::glib::clone::Downgrade::downgrade(&view.webview()));
        #[cfg(target_os = "linux")]
        crate::auto_gtk::on_process_ended(&view, ended);
        #[cfg(windows)]
        crate::auto_win::on_process_ended(&view, ended);
        #[cfg(target_os = "linux")]
        if store == Store::Agent {
            crate::gtk_window::full_screen_key(&view);
        } else {
            let (shared, notify, page) = (shared.clone(), self.notify.clone(), id.to_string());
            crate::gtk_window::stuck_close_key(&view, close_waits, move || {
                if let Some(call) = shared.stuck_page_key(&page, "closeTab") {
                    notify(NativeNote::PageShell { window: call.window, script: call.script });
                }
            });
        }
        #[cfg(target_os = "linux")]
        crate::gtk_window::page_menu(&view, self.page_menu.then(|| {
            let (shared, page) = (shared.clone(), id.to_string());
            Box::new(move |asked: Value| if let Some(em) = shared.emitter(&page) { em.emit("contextMenu", asked) }) as Box<dyn Fn(Value)>
        }));
        #[cfg(windows)]
        if let Err(error) = observe_frame_messages(&view, frame_hook) {
            tracing::warn!(%error, "Could not observe presses in embedded frames");
        }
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
        #[cfg(target_os = "linux")]
        super::popups::connect(self, &view, id);
        // Prompts, permissions, logins, file choosers and the network log.
        #[allow(clippy::let_unit_value)]
        let auto = attach_automation(&view, &shared, id);
        set_view_devtools(&view, self.developer_mode);
        Ok((view, auto))
    }
}
