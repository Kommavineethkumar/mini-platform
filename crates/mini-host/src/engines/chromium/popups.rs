//! New windows that a page asks for. The Browser shows each as a tab, and Mini has no use for the engine's own window, so:
//!
//! * A window that a script opened and can talk to ("Sign in with …", a payment page) is kept, because only the engine can make one
//!   that knows its opener. It becomes a page of the opener's app right away, `newWindow {url, popup}` names it, and the app opens a
//!   tab that takes it with `create {popup}` (CONTRACT § 3.1). Nobody takes it: it goes. Only for a page made with `create {popups}`.
//! * Of any other the app hears the address alone (`newWindow {url}`) and opens it in a page of its own; the engine's window goes.
//! * A link that the person opened with Ctrl, Cmd, Shift or the middle button: the engine's window names no opener at all, so who
//!   asked is known from what the page asked for just before (`Page.frameRequestedNavigation`).
use super::*;

/// How long a window waits for its app. A page may open an empty one first and send it on once its server has answered.
const UNCLAIMED: Duration = Duration::from_secs(60);
/// At most this many wait at a time; a page that opens more gets them the plain way.
const MOST: usize = 4;
/// How long after a page asked for a window the engine's window can still be the one it asked for.
const ASKED_FOR: Duration = Duration::from_secs(5);
/// How long a window whose app opens the address itself may take to show a page or to turn out to be a file.
const GOES: Duration = Duration::from_secs(2);

/// A window that a page opened and that its app has not been told of yet.
pub(super) struct Opened {
    pub(super) opener: String,
    /// The page it is being made into; `None`: only its address goes to the app.
    page: Option<String>,
    /// That page is set up.
    ready: bool,
    url: Option<String>,
}

/// A window that a page asked for with a pressed link.
pub(super) struct Asked {
    pack: String,
    store: Store,
    opener: String,
    url: String,
    behind: bool,
    at: Instant,
}

fn real(url: &str) -> Option<&str> {
    Some(url).filter(|u| !u.is_empty() && *u != "about:blank")
}

impl Chromium {
    /// `Page.frameRequestedNavigation`: a frame is about to open something. Only what goes to a new window matters here.
    pub(super) fn window_asked(&self, pack: &str, store: Store, session: Option<&str>, p: &Value) {
        let behind = match p["disposition"].as_str() {
            Some("newTab") => true,
            Some("newWindow") => false,
            _ => return,
        };
        let (Some((opener, _)), Some(url)) = (self.tab_any_session(pack, store, session), p["url"].as_str()) else { return };
        let mut asked = self.windows_asked.lock().unwrap();
        asked.retain(|a| a.at.elapsed() < ASKED_FOR);
        if asked.len() < 32 {
            asked.push_back(Asked { pack: pack.into(), store, opener, url: url.into(), behind, at: Instant::now() });
        }
    }

    fn take_asked(&self, pack: &str, store: Store, url: &str) -> Option<Asked> {
        let mut asked = self.windows_asked.lock().unwrap();
        asked.retain(|a| a.at.elapsed() < ASKED_FOR);
        let at = asked.iter().position(|a| a.pack == pack && a.store == store && a.url == url)?;
        asked.remove(at)
    }

    /// The page that holds the document `target`: its own, or that of a frame of another site inside it.
    fn page_holding(&self, pack: &str, store: Store, target: &str) -> Option<(String, Tab)> {
        self.tab_by_target(pack, store, target).or_else(|| {
            let tabs = self.tabs.lock().unwrap();
            tabs.iter().find(|(_, t)| t.pack == pack && t.store == store && t.auto.children().iter().any(|(_, c)| c.frame_id == target)).map(|(k, t)| (k.clone(), t.clone()))
        })
    }

    /// `Target.targetCreated` for a page nobody in Mini asked for.
    pub(super) fn window_made(self: &Arc<Self>, pack: &str, store: Store, info: &Value) {
        let Some(target) = info["targetId"].as_str() else { return };
        let url = real(info["url"].as_str().unwrap_or(""));
        let Some(opener) = info["openerId"].as_str() else {
            if let Some(asked) = url.and_then(|u| self.take_asked(pack, store, u)) {
                self.window_told(pack, store, &asked.opener, target, &asked.url, asked.behind);
                self.close_later(pack, store, target);
            }
            return;
        };
        let Some((opener_id, t)) = self.page_holding(pack, store, opener) else { return };
        if self.keeps_opener(info, &opener_id, &t) {
            if let Some(b) = self.browser_for(pack, store) {
                let page = format!("{ID_PREFIX}{}", new_id("wv"));
                self.popups.lock().unwrap().insert(target.into(), Opened { opener: opener_id, page: Some(page.clone()), ready: false, url: url.map(String::from) });
                tokio::spawn(self.clone().make_popup(b, page, target.to_string(), t));
                return;
            }
        }
        match url {
            Some(url) => {
                self.window_told(pack, store, &opener_id, target, url, false);
                self.close_later(pack, store, target);
            }
            None => {
                self.popups.lock().unwrap().insert(target.into(), Opened { opener: opener_id, page: None, ready: false, url: None });
            }
        }
    }

    fn keeps_opener(&self, info: &Value, opener_id: &str, opener: &Tab) -> bool {
        // A page that is kept out of somewhere opens nothing that isn't.
        if !opener.popups || info["canAccessOpener"] != json!(true) || self.stay_out.lock().unwrap().contains_key(opener_id) {
            return false;
        }
        let waiting = self.popups.lock().unwrap().values().filter(|o| o.page.is_some()).count();
        let tabs = self.tabs.lock().unwrap();
        waiting + tabs.values().filter(|t| t.unclaimed).count() < MOST && tabs.len() < MAX_TOTAL && tabs.values().filter(|t| t.app_id == opener.app_id).count() < MAX_PER_APP
    }

    async fn make_popup(self: Arc<Self>, b: Arc<Browser>, page: String, target: String, opener: Tab) {
        let blocked = {
            let blocked = self.blocked.lock().unwrap();
            self.popups.lock().unwrap().get(&target).and_then(|o| blocked.get(&o.opener).cloned())
        };
        if let Some(hosts) = blocked {
            self.blocked.lock().unwrap().insert(page.clone(), hosts);
            self.note_blocked();
        }
        let made = async {
            let r = b.cdp.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await?;
            let session = r["sessionId"].as_str().ok_or_else(|| upstream("The engine did not attach to the page."))?.to_string();
            // As large as the page that opens it, which is where its tab will be: a page that looks at its size finds the right one.
            let seed = TabSeed {
                app_id: opener.app_id.clone(), view_instance: opener.view_instance.clone(), context: opener.context.clone(), store: opener.store, pack: opener.pack.clone(),
                size: (opener.width, opener.height), scale: opener.scale, quality: opener.quality, visible: false, url: "about:blank".into(), hold_downloads: opener.hold_downloads,
                stay_out: None, popups: true, made: Some((target.clone(), session.clone())),
            };
            self.open_tab(&b, page.clone(), seed).await?;
            // What it did before anyone listened.
            let (info, state) = tokio::join!(
                b.cdp.send("Target.getTargetInfo", json!({ "targetId": target }), None),
                b.cdp.send("Runtime.evaluate", json!({ "expression": "document.readyState", "returnByValue": true }), Some(&session)),
            );
            let info = info?["targetInfo"].clone();
            let busy = state.is_ok_and(|s| s["result"]["value"].as_str().is_some_and(|v| v != "complete"));
            self.update(&page, |t| {
                if let Some(url) = info["url"].as_str().filter(|u| !u.is_empty()) { t.url = url.into(); }
                if let Some(title) = info["title"].as_str() { t.title = title.into(); }
                t.loading |= busy && !t.settled;
            });
            MiniResult::Ok(info["url"].as_str().and_then(real).map(String::from))
        }
        .await;
        match made {
            Ok(url) => {
                if let Some(o) = self.popups.lock().unwrap().get_mut(&target) {
                    o.ready = true;
                    o.url = o.url.take().or(url);
                }
                self.popup_told(&target);
                tokio::time::sleep(UNCLAIMED).await;
                self.popup_forgotten(&page);
            }
            Err(e) => {
                tracing::warn!(error = %e.message, "a window opens without the page that opened it");
                let gone = self.popups.lock().unwrap().remove(&target);
                self.popup_forgotten(&page);
                self.clear_blocked(&page);
                if let Some(Opened { opener, url: Some(url), .. }) = gone {
                    self.window_told(&b.pack, b.store, &opener, &target, &url, false);
                    self.close_window(&b.pack, b.store, &target);
                }
            }
        }
    }

    /// The app hears of a kept window once it is set up and has an address to show.
    fn popup_told(&self, target: &str) {
        let (opener, page, url) = {
            let mut popups = self.popups.lock().unwrap();
            let Some(o) = popups.get(target).filter(|o| o.ready && o.url.is_some()) else { return };
            let told = (o.opener.clone(), o.page.clone(), o.url.clone());
            popups.remove(target);
            told
        };
        let (Some(page), Some(url)) = (page, url) else { return };
        let app = { self.tabs.lock().unwrap().get(&page).map(|t| (t.app_id.clone(), t.pack.clone(), t.store)) };
        let Some((app, pack, store)) = app else { return };
        self.page_event(&app, &opener, "newWindow", json!({ "url": url, "popup": page, "engine": pack, "store": store.as_str() }));
    }

    /// `Target.targetInfoChanged`. `true`: a window that only its address is wanted of; there is nothing else to do for it.
    pub(super) fn window_moved(&self, pack: &str, store: Store, target: &str, url: &str) -> bool {
        if self.windows_told.lock().unwrap().iter().any(|w| w == target) {
            self.close_window(pack, store, target);
            return true;
        }
        let Some(url) = real(url) else { return self.popups.lock().unwrap().get(target).is_some_and(|o| o.page.is_none()) };
        let plain = {
            let mut popups = self.popups.lock().unwrap();
            let Some(o) = popups.get_mut(target) else { return false };
            if o.page.is_some() {
                o.url = Some(url.into());
                None
            } else {
                popups.remove(target).map(|o| o.opener)
            }
        };
        match plain {
            Some(opener) => {
                self.window_told(pack, store, &opener, target, url, false);
                self.close_window(pack, store, target);
                true
            }
            None => {
                self.popup_told(target);
                false
            }
        }
    }

    /// The app opens the address in a page that it owns; the engine's own window has no use any more.
    fn window_told(&self, pack: &str, store: Store, opener: &str, target: &str, url: &str, behind: bool) {
        self.take_asked(pack, store, url);
        let app = self.tabs.lock().unwrap().get(opener).map(|t| t.app_id.clone());
        if let Some(app) = app {
            let mut fields = json!({ "url": url, "engine": pack, "store": store.as_str() });
            if behind {
                fields["behind"] = json!(true);
            }
            self.page_event(&app, opener, "newWindow", fields);
        }
        {
            let mut told = self.windows_told.lock().unwrap();
            told.push_back(target.into());
            if told.len() > 32 {
                told.pop_front();
            }
        }
    }

    /// Closed the moment it was made, a window would save a file that it just began to fetch without the engine saying a word of it.
    /// So it goes once it has shown what it is (`window_moved`; for a file Chrome closes it itself, see `drop_window_file`).
    fn close_later(&self, pack: &str, store: Store, target: &str) {
        let Some(b) = self.browser_for(pack, store) else { return };
        let target = target.to_string();
        tokio::spawn(async move {
            tokio::time::sleep(GOES).await;
            b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
        });
    }

    fn close_window(&self, pack: &str, store: Store, target: &str) {
        if let Some(b) = self.browser_for(pack, store) {
            b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
        }
    }

    /// Close a kept window that no tab took.
    pub(in crate::engines) fn popup_forgotten(&self, page: &str) {
        let t = {
            let mut tabs = self.tabs.lock().unwrap();
            if !tabs.get(page).is_some_and(|t| t.unclaimed) {
                return;
            }
            tabs.remove(page)
        };
        let Some(t) = t else { return };
        self.sessions.lock().unwrap().remove(&t.session);
        self.popups.lock().unwrap().remove(&t.target);
        self.clear_blocked(page);
        t.cdp.post("Target.closeTarget", json!({ "targetId": t.target }), None);
    }

    /// `create {popup}`: a tab of the same app takes the window. `None`: it is not one of this engine and store, so the tab gets a page of its own.
    #[allow(clippy::too_many_arguments)]
    pub(in crate::engines) async fn take_popup(self: &Arc<Self>, page: &str, app: &str, pack: &str, store: Store, view_instance: &str, size: (u32, u32), scale: f64, visible: bool, quality: u8, hold_downloads: bool) -> MiniResult<Option<Value>> {
        {
            let mut tabs = self.tabs.lock().unwrap();
            let t = tabs.get_mut(page).filter(|t| t.app_id == app && t.unclaimed).ok_or_else(|| MiniError::not_found("That window has closed."))?;
            if t.pack != pack || t.store != store {
                drop(tabs);
                self.popup_forgotten(page);
                return Ok(None);
            }
            t.unclaimed = false;
            t.view_instance = view_instance.into();
            t.owner_gen += 1;
            t.quality = quality;
            t.hold_downloads = hold_downloads;
        }
        self.set_bounds(page, app, Some(view_instance), size, Some(scale)).await?;
        if visible {
            self.set_visible(page, app, Some(view_instance), true).await?;
        }
        let t = self.tab_of(page, app)?;
        Ok(Some(json!({ "id": page, "engine": t.pack, "offscreen": true, "url": t.url, "title": t.title, "loading": t.loading })))
    }
}
