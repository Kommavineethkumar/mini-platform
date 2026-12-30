//! Chromium provider: automation events and prompts (CONTRACT § 3.1.1). Everything the browser reports about a
//! page besides its pixels arrives here: console, network, dialogs, permission requests (through a page-world
//! hook, see `autostate::HOOK`), HTTP auth, file choosers, and the sessions of out-of-process iframes.

use super::*;
use crate::engines::autolog::{console_from_api, console_from_exception, console_from_log};
use crate::engines::autoplan::{err, Answer, WORLD_NAME};
use crate::engines::autostate::{cdp_permission, normalize_origin, parse_binding, parse_menu_notice, permission_hook_js, CtxInfo, Prompt, PromptKind, Untaken};
use mini_contract::BoxFuture;

/// What the open-file dialog is asked for. `view_instance` names the Mini window the page is drawn in (a pop-out's
/// `pop_<windowId>`, else the main window), so the dialog opens over that window.
#[derive(Clone)]
pub struct PickRequest {
    pub context: Context,
    pub multiple: bool,
    pub accept: Vec<String>,
    pub app_id: String,
    pub view_instance: String,
}

/// The host's open-file dialog. The desktop registers one (`Engines::set_file_picker`); without it `pick` is
/// `unsupported`. It returns the chosen paths, or `None` when the person cancelled. The paths go straight to the
/// engine: nothing above this call (the app, an agent) ever sees them.
pub trait FilePicker: Send + Sync {
    fn pick(&self, req: PickRequest) -> BoxFuture<'static, Option<Vec<PathBuf>>>;
}

const MAX_PENDING_PERMISSIONS: usize = 8;

impl Chromium {
    pub fn set_file_picker(&self, p: Arc<dyn FilePicker>) {
        let _ = self.picker.set(p);
    }

    pub fn has_file_picker(&self) -> bool {
        self.picker.get().is_some()
    }

    pub(super) fn browser_for(&self, pack: &str, store: Store) -> Option<Arc<Browser>> {
        self.browsers.lock().unwrap().get(&(pack.to_string(), store)).cloned()
    }

    /// The page an event came from: its own session or the session of one of its out-of-process frames.
    pub(super) fn tab_any_session(&self, pack: &str, store: Store, session: Option<&str>) -> Option<(String, Tab)> {
        let s = session?;
        self.tabs.lock().unwrap().iter().find(|(_, t)| t.pack == pack && t.store == store && (t.session == s || t.auto.has_child(s))).map(|(k, t)| (k.clone(), t.clone()))
    }

    /// Lightweight lookup for high-frequency network events: returns `(tab_id, PageAuto, is_main_session)` without cloning `Tab`.
    fn auto_of_session(&self, pack: &str, store: Store, session: Option<&str>) -> Option<(String, Arc<PageAuto>, bool)> {
        let s = session?;
        self.tabs
            .lock()
            .unwrap()
            .iter()
            .find(|(_, t)| t.pack == pack && t.store == store && (t.session == s || t.auto.has_child(s)))
            .map(|(k, t)| (k.clone(), t.auto.clone(), t.session == s))
    }

    /// Remove a page's `setBlocked` entry and keep the lock-free `has_blocked` flag in sync.
    pub(super) fn clear_blocked(&self, id: &str) {
        self.blocked.lock().unwrap().remove(id);
        self.stay_out.lock().unwrap().remove(id);
        self.note_blocked();
    }

    /// Whether any page has something to be held back for: only then does a paused request wait for a look at it.
    pub(super) fn note_blocked(&self) {
        let any = !self.blocked.lock().unwrap().is_empty() || !self.stay_out.lock().unwrap().is_empty();
        self.has_blocked.store(any, Ordering::Relaxed);
    }

    /// `create {stayOut}`: from now on no document of this page is asked for at such an address.
    pub(super) fn keep_out(&self, id: &str, rule: StayOut, way: Option<OwnWay>) {
        self.stay_out.lock().unwrap().insert(id.to_string(), StaysOut { rule: Arc::new(rule), refused: None, asked: None, _way: way });
        self.note_blocked();
    }

    /// A browser context for one page, whose connections all go through a way out that looks at each (`engines/guarded_way.rs`).
    /// It takes no downloads: nobody is there to keep one.
    pub(super) async fn own_way(self: &Arc<Self>, b: &Arc<Browser>, id: &str, rule: &StayOut) -> MiniResult<OwnWay> {
        let (engine, page) = (Arc::downgrade(self), id.to_string());
        let way = GuardedWay::open(rule.clone(), Arc::new(move |host, why| {
            let Some(engine) = engine.upgrade() else { return };
            let mut pages = engine.stay_out.lock().unwrap();
            if let Some(p) = pages.get_mut(&page).filter(|p| p.asked.as_deref() == Some(host)) {
                p.refused = Some(why);
            }
        }))
        .await
        .map_err(|e| MiniError::internal(format!("the page's way out could not be opened: {e}")))?;
        // Chromium goes to this computer directly unless told otherwise.
        let r = b.cdp.send("Target.createBrowserContext", json!({ "disposeOnDetach": true, "proxyServer": format!("socks5://127.0.0.1:{}", way.port()), "proxyBypassList": "<-loopback>" }), None).await?;
        let context = r["browserContextId"].as_str().ok_or_else(|| upstream("The engine did not open a page."))?.to_string();
        let _ = b.cdp.send("Browser.setDownloadBehavior", json!({ "behavior": "deny", "browserContextId": context }), None).await;
        Ok(OwnWay { _way: way, cdp: b.cdp.clone(), context })
    }

    /// Why the page was last kept from an address, if it was.
    pub(super) fn stayed_out(&self, id: &str) -> Option<Refused> {
        self.stay_out.lock().unwrap().get(id).and_then(|s| s.refused)
    }

    /// Whether a paused request is a document, of the page or of a frame in it, at an address its `stayOut` refuses.
    fn paused_stays_out(&self, pack: &str, store: Store, session: Option<&str>, p: &Value) -> bool {
        if p["resourceType"] != "Document" || self.stay_out.lock().unwrap().is_empty() {
            return false;
        }
        let Some(s) = session else { return false };
        let found = self.tabs.lock().unwrap().iter().find(|(_, t)| t.pack == pack && t.store == store && (t.session == s || t.auto.has_child(s))).map(|(k, t)| (k.clone(), t.target.clone()));
        let Some((id, target)) = found else { return false };
        let mut pages = self.stay_out.lock().unwrap();
        let Some(page) = pages.get_mut(&id) else { return false };
        let url = p["request"]["url"].as_str().unwrap_or("");
        let (why, main) = (page.rule.refuses(url), p["frameId"].as_str() == Some(target.as_str()));
        if main {
            page.asked = crate::engines::sites::origin_of(url).and_then(|o| crate::engines::sites::host_of_origin(&o).map(str::to_string));
            page.refused = why;
        }
        why.is_some()
    }

    /// Whether third-party cookies are blocked for pages of `store`.
    pub(super) fn block_third_party(&self, store: Store) -> bool {
        if let Some(b) = self.policy.lock().unwrap().get(&store) {
            return *b;
        }
        self.state
            .get()
            .and_then(|w| w.upgrade())
            .and_then(|s| s.store.setting_get("browser.thirdPartyCookies").ok().flatten())
            .and_then(|v| v.as_str().map(String::from))
            .map(|v| v != "allow")
            .unwrap_or(true)
    }

    // ------------------------------------------------------------------------------------------ setup

    /// Turn on everything a page needs for § 3.1.1. A domain the browser refuses is skipped (the op that needs it
    /// then reports the failure). `Page.enable` is already issued by `open_tab`.
    pub(super) async fn auto_setup(self: &Arc<Self>, b: &Arc<Browser>, id: &str, session: &str) {
        let Some((auto, store)) = self.tabs.lock().unwrap().get(id).map(|t| (t.auto.clone(), t.store)) else { return };
        let blocked = self.blocked.lock().unwrap().get(id).cloned();
        self.setup_session(b, &auto, store, session, false, blocked.as_deref().map(Vec::as_slice)).await;
    }

    async fn setup_session(
        &self,
        b: &Arc<Browser>,
        auto: &Arc<crate::engines::autostate::PageAuto>,
        store: Store,
        session: &str,
        enable_page: bool,
        blocked: Option<&[String]>,
    ) {
        let s = Some(session);
        let c = &b.cdp;
        let hook = permission_hook_js(&auto.bind, &auto.done);
        let fetch_params = fetch_enable_params(blocked);
        let block_3p = self.block_third_party(store);
        // CDP processes commands on a session in FIFO order, so issuing `Network.setCookieControls`
        // right after `Network.enable` in one parallel batch saves a full round-trip per tab and OOPIF.
        // `Network.enable` sets zero response-body buffer limits because Mini never calls `Network.getResponseBody`,
        // avoiding up to 100 MB/target of response-body copying in Chromium RAM.
        let _ = tokio::join!(
            async {
                if enable_page {
                    let _ = c.send("Page.enable", json!({}), s).await;
                }
            },
            c.send("Runtime.enable", json!({}), s),
            c.send("Log.enable", json!({}), s),
            c.send("Network.enable", json!({ "maxTotalBufferSize": 0, "maxResourceBufferSize": 0, "maxPostDataSize": 0 }), s),
            c.send("Fetch.enable", fetch_params, s),
            c.send("Page.setInterceptFileChooserDialog", json!({ "enabled": true }), s),
            c.send("Runtime.addBinding", json!({ "name": auto.bind }), s),
            // `watch` notices: exposed only to the page agent's isolated worlds, never to page script.
            c.send("Runtime.addBinding", json!({ "name": auto.watch_bind, "executionContextName": WORLD_NAME }), s),
            self.media_setup(b, session),
            c.send("Page.addScriptToEvaluateOnNewDocument", json!({ "source": hook, "runImmediately": true }), s),
            // Experimental, per target, and only effective after `Network.enable`.
            c.send("Network.setCookieControls", json!({ "enableThirdPartyCookieRestriction": block_3p }), s),
            c.send("Target.setAutoAttach", json!({ "autoAttach": true, "waitForDebuggerOnStart": false, "flatten": true, "filter": [{ "type": "iframe" }, { "exclude": true }] }), s),
        );
    }

    /// `setStorePolicy`: remember it and apply it to every open page of the store. Pages may need a reload
    /// before already-loaded content behaves differently (Chrome's own note on `Network.setCookieControls`).
    pub async fn set_store_policy(self: &Arc<Self>, store: Store, block: bool) {
        let changed = {
            let mut policy = self.policy.lock().unwrap();
            policy.insert(store, block) != Some(block)
        };
        if !changed {
            return;
        }
        let tabs: Vec<Tab> = self.tabs.lock().unwrap().values().filter(|t| t.store == store).cloned().collect();
        if tabs.is_empty() {
            return;
        }
        let mut futs = Vec::new();
        for t in tabs {
            let Some(b) = self.browser_for(&t.pack, t.store) else { continue };
            let mut sessions = vec![t.session.clone()];
            sessions.extend(t.auto.children().into_iter().map(|(s, _)| s));
            for s in sessions {
                let b = b.clone();
                futs.push(async move {
                    let _ = b.cdp.send("Network.setCookieControls", json!({ "enableThirdPartyCookieRestriction": block }), Some(&s)).await;
                });
            }
        }
        futures_util::future::join_all(futs).await;
    }

    /// `setBlocked` (BRW-20): from now on this page's requests to `hosts` (and hosts under them) fail as blocked by
    /// the client, unless the page itself is that site; an empty list lifts the block. Updates `Fetch.enable` on the
    /// page's sessions so only matching hosts (plus Document navigations for HTTP auth) are intercepted.
    pub async fn set_blocked(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, hosts: Vec<String>) -> MiniResult<Value> {
        let (t, b, _guard) = self.owned_by_view(id, app, instance).await?;
        let n = hosts.len();
        let params = fetch_enable_params(if hosts.is_empty() { None } else { Some(&hosts) });
        {
            let mut m = self.blocked.lock().unwrap();
            if hosts.is_empty() {
                m.remove(id);
            } else {
                m.insert(id.to_string(), Arc::new(hosts));
            }
        }
        self.note_blocked();
        let mut sessions = vec![t.session.clone()];
        sessions.extend(t.auto.children().into_iter().map(|(s, _)| s));
        let mut futs = Vec::with_capacity(sessions.len());
        for s in sessions {
            let b = b.clone();
            let params = params.clone();
            futs.push(async move {
                let _ = b.cdp.send("Fetch.enable", params, Some(&s)).await;
            });
        }
        futures_util::future::join_all(futs).await;
        Ok(json!({ "ok": true, "blocked": n }))
    }

    /// Whether a paused request is one its page's `setBlocked` cuts. The page's main document never is.
    fn paused_blocked(&self, pack: &str, store: Store, session: Option<&str>, p: &Value) -> bool {
        if !self.has_blocked.load(Ordering::Relaxed) {
            return false;
        }
        let Some(s) = session else { return false };
        let found = self.tabs.lock().unwrap().iter().find(|(_, t)| t.pack == pack && t.store == store && (t.session == s || t.auto.has_child(s))).map(|(k, t)| (k.clone(), t.url.clone(), t.target.clone()));
        let Some((id, url, target)) = found else { return false };
        let Some(hosts) = self.blocked.lock().unwrap().get(&id).cloned() else { return false };
        if p["resourceType"] == "Document" && p["frameId"].as_str() == Some(target.as_str()) {
            return false;
        }
        let top = crate::engines::sites::origin_of(&url);
        let top_host = top.as_deref().and_then(crate::engines::sites::host_of_origin);
        crate::engines::sites::blocks(p["request"]["url"].as_str().unwrap_or(""), top_host, &hosts)
    }

    // ------------------------------------------------------------------------------------------ events

    /// Handle an automation event. `true`: consumed (the screencast and navigation code never sees it).
    pub(super) fn auto_event(self: &Arc<Self>, pack: &str, store: Store, ev: &CdpEvent) -> bool {
        let p = &ev.params;
        let sess = ev.session_id.as_deref();
        let m = ev.method.as_str();
        match m {
            "Fetch.requestPaused" => {
                if let (Some(b), Some(rid)) = (self.browser_for(pack, store), p["requestId"].as_str()) {
                    let looks = self.has_blocked.load(Ordering::Relaxed);
                    if looks && self.paused_stays_out(pack, store, sess, p) {
                        // Aborted, not blocked: the page stays on the document it has, with no error page in its place.
                        b.cdp.post("Fetch.failRequest", json!({ "requestId": rid, "errorReason": "Aborted" }), sess);
                    } else if looks && self.paused_blocked(pack, store, sess, p) {
                        b.cdp.post("Fetch.failRequest", json!({ "requestId": rid, "errorReason": "BlockedByClient" }), sess);
                    } else {
                        b.cdp.post("Fetch.continueRequest", json!({ "requestId": rid }), sess);
                    }
                }
                true
            }
            "Fetch.authRequired" => {
                self.on_auth(pack, store, sess, p);
                true
            }
            "Page.javascriptDialogOpening" => {
                self.on_dialog(pack, store, sess, p);
                true
            }
            "Page.javascriptDialogClosed" => {
                if let Some((id, t)) = self.tab_any_session(pack, store, sess) {
                    // Closed by the page, a navigation or an answer that already took the prompt.
                    let _ = id;
                    if let Some(sid) = sess.and_then(|s| t.auto.take_dialog_of(s)) {
                        tracing::debug!(request = %sid, "dialog closed without an answer");
                    }
                }
                true
            }
            "Page.fileChooserOpened" => {
                self.on_file_chooser(pack, store, sess, p);
                true
            }
            "Runtime.consoleAPICalled" | "Runtime.exceptionThrown" | "Log.entryAdded" => {
                if let Some((id, t)) = self.tab_any_session(pack, store, sess) {
                    let now = now_ms();
                    let isolated = p["executionContextId"].as_i64().and_then(|c| sess.and_then(|s| t.auto.ctx(s, c))).is_some_and(|c| c.isolated);
                    let entry = match m {
                        "Runtime.consoleAPICalled" if !isolated => console_from_api(p, now),
                        "Runtime.exceptionThrown" => Some(console_from_exception(p, now)),
                        "Log.entryAdded" => console_from_log(p, now),
                        _ => None,
                    };
                    if let Some(e) = entry {
                        let level = e.level;
                        let (seq, emit) = t.auto.push_console(e, Instant::now());
                        if emit {
                            self.page_event(&t.app_id, &id, "console", json!({ "seq": seq, "level": level }));
                        }
                    }
                }
                true
            }
            "Network.requestWillBeSent" | "Network.responseReceived" | "Network.loadingFinished" | "Network.loadingFailed" => {
                if let (Some((_, auto, is_main)), Some(s)) = (self.auto_of_session(pack, store, sess), sess) {
                    // Look again (`docCache`): a document's own response, kept by loader until the main frame commits one.
                    if m == "Network.responseReceived" && is_main && p["type"].as_str() == Some("Document") {
                        if let Some(loader) = p["loaderId"].as_str() {
                            auto.doc_response(loader, crate::engines::sites::cdp_cache_control(&p["response"]["headers"]).as_deref());
                        }
                    }
                    // The error page that takes a failed document's place does not say why it is there; this does.
                    if m == "Network.loadingFailed" && is_main && p["type"].as_str() == Some("Document") {
                        if let (Some(loader), Some(why)) = (p["requestId"].as_str(), p["errorText"].as_str().filter(|e| !e.is_empty())) {
                            auto.doc_failed(loader, why);
                        }
                    }
                    auto.network_event(s, m, p, now_ms());
                }
                true
            }
            "Runtime.executionContextCreated" => {
                if let (Some((id, t)), Some(s)) = (self.tab_any_session(pack, store, sess), sess) {
                    let c = &p["context"];
                    if let Some(cid) = c["id"].as_i64() {
                        let isolated = c["name"].as_str() == Some(WORLD_NAME);
                        let default = c["auxData"]["isDefault"].as_bool().unwrap_or(false);
                        // Tracked first, so a `setMuted` ordered after the reconciliation below reaches it too.
                        t.auto.add_ctx(
                            s,
                            cid,
                            CtxInfo {
                                origin: c["origin"].as_str().unwrap_or("").to_string(),
                                frame_id: c["auxData"]["frameId"].as_str().unwrap_or("").to_string(),
                                isolated,
                                default,
                                epoch: 0,
                            },
                        );
                        if let (true, Some(b)) = (default && !isolated, self.browser_for(pack, store)) {
                            self.media_context_created(b, id, s.to_string(), cid);
                        }
                    }
                }
                true
            }
            "Runtime.executionContextDestroyed" => {
                if let (Some((id, t)), Some(s), Some(c)) = (self.tab_any_session(pack, store, sess), sess, p["executionContextId"].as_i64()) {
                    t.auto.forget_ctx(s, c);
                    self.clear_audio(&id,s,Some(c));
                }
                true
            }
            "Runtime.executionContextsCleared" => {
                if let (Some((id, t)), Some(s)) = (self.tab_any_session(pack, store, sess), sess) {
                    t.auto.forget_session_ctxs(s);
                    self.clear_audio(&id,s,None);
                }
                true
            }
            "Runtime.bindingCalled" => {
                if !self.media_binding(pack,store,sess,p) && !self.watch_binding(pack, store, sess, p) { self.on_binding(pack, store, sess, p); }
                true
            }
            "Target.attachedToTarget" => {
                // An out-of-process iframe of a page we drive: drive it too.
                let info = &p["targetInfo"];
                if info["type"].as_str() != Some("iframe") {
                    return false;
                }
                let (Some(child), Some(frame)) = (p["sessionId"].as_str(), info["targetId"].as_str()) else { return true };
                let Some((id, auto, _)) = self.auto_of_session(pack, store, sess) else { return true };
                auto.add_child(child, frame, info["parentFrameId"].as_str());
                if let Some(b) = self.browser_for(pack, store) {
                    let blocked = self.blocked.lock().unwrap().get(&id).cloned();
                    let child = child.to_string();
                    let me = self.clone();
                    tokio::spawn(async move { me.setup_session(&b, &auto, store, &child, true, blocked.as_deref().map(Vec::as_slice)).await });
                }
                true
            }
            "Target.detachedFromTarget" => {
                if let (Some((id, t)), Some(child)) = (self.tab_any_session(pack, store, sess), p["sessionId"].as_str()) {
                    t.auto.remove_child(child);
                    self.clear_audio(&id,child,None);
                }
                false
            }
            "Page.frameNavigated" => {
                if let Some((_, t)) = self.tab_any_session(pack, store, sess) {
                    if let Some(fid) = p["frame"]["id"].as_str() {
                        // Only the frame's earlier documents: the new one's contexts may already be tracked.
                        t.auto.forget_frame(fid);
                    }
                    let main = p["frame"].get("parentId").is_none_or(|v| v.is_null()) && sess == Some(t.session.as_str());
                    if main {
                        // The watched document is gone; the Browser re-arms for the new one if it still waits.
                        if let Some(fid) = p["frame"]["id"].as_str() {
                            t.auto.disarm_frame(fid);
                        }
                        // X-ray: the new document's other origins are counted from here.
                        t.auto.sites_start(p["frame"]["url"].as_str().unwrap_or(""), now_ms());
                        t.auto.doc_commit(p["frame"]["loaderId"].as_str());
                        self.revoke_once(pack, store, &t, p["frame"]["securityOrigin"].as_str().unwrap_or(""));
                    }
                }
                false
            }
            "Page.frameStartedLoading" => {
                if let Some((_, t)) = self.tab_any_session(pack, store, sess) {
                    if t.main_frame.as_deref() == p["frameId"].as_str() && sess == Some(t.session.as_str()) {
                        t.auto.bump_nav();
                    }
                }
                false
            }
            _ => false,
        }
    }

    // ---------------------------------------------------------------------------------------- prompts

    fn arm_expiry(self: &Arc<Self>, id: &str, t: &Tab, request: &str, kind: PromptKind) {
        let (me, id, t, request) = (self.clone(), id.to_string(), t.clone(), request.to_string());
        tokio::spawn(async move {
            // The backstop moves later when `holdPrompt` is called; look again each time it passes.
            loop {
                let Some(due) = t.auto.prompt_deadline(&request) else { return };
                let now = Instant::now();
                if due > now {
                    tokio::time::sleep(due - now).await;
                    continue;
                }
                if let Some(pr) = t.auto.take_if_due(&request, now) {
                    tracing::debug!(page = %id, kind = kind.event(), "prompt timed out");
                    let _ = me.finish_prompt(&t, pr, safe_answer(kind)).await;
                }
                return;
            }
        });
    }

    fn on_dialog(self: &Arc<Self>, pack: &str, store: Store, sess: Option<&str>, p: &Value) {
        let Some((id, t)) = self.tab_any_session(pack, store, sess) else {
            // A page we do not know: do not leave it blocked.
            if let Some(b) = self.browser_for(pack, store) {
                b.cdp.post("Page.handleJavaScriptDialog", json!({ "accept": false }), sess);
            }
            return;
        };
        let request = t.auto.add_prompt(PromptKind::Dialog, sess.unwrap_or(""), json!({}));
        let mut f = json!({ "requestId": request, "kind": p["type"].as_str().unwrap_or("alert"), "message": p["message"].as_str().unwrap_or("") });
        if p["type"].as_str() == Some("prompt") {
            f["defaultText"] = json!(p["defaultPrompt"].as_str().unwrap_or(""));
        }
        self.page_event(&t.app_id, &id, "dialog", f);
        t.auto.signal.notify_waiters();
        self.arm_expiry(&id, &t, &request, PromptKind::Dialog);
    }

    fn on_auth(self: &Arc<Self>, pack: &str, store: Store, sess: Option<&str>, p: &Value) {
        let fetch_id = p["requestId"].as_str().unwrap_or("").to_string();
        let Some((id, t)) = self.tab_any_session(pack, store, sess) else {
            if let Some(b) = self.browser_for(pack, store) {
                b.cdp.post("Fetch.continueWithAuth", json!({ "requestId": fetch_id, "authChallengeResponse": { "response": "CancelAuth" } }), sess);
            }
            return;
        };
        let ch = &p["authChallenge"];
        let host = ch["origin"].as_str().and_then(|o| o.split_once("://").map(|x| x.1)).unwrap_or("").trim_end_matches('/').to_string();
        let request = t.auth_prompt(sess.unwrap_or(""), &fetch_id);
        let mut f = json!({
            "requestId": request, "host": host, "scheme": auth_scheme(ch["scheme"].as_str().unwrap_or("")),
            "isProxy": ch["source"].as_str() == Some("Proxy"),
        });
        if let Some(r) = ch["realm"].as_str().filter(|r| !r.is_empty()) {
            f["realm"] = json!(r);
        }
        self.page_event(&t.app_id, &id, "authRequest", f);
        t.auto.signal.notify_waiters();
        self.arm_expiry(&id, &t, &request, PromptKind::Auth);
    }

    fn on_file_chooser(self: &Arc<Self>, pack: &str, store: Store, sess: Option<&str>, p: &Value) {
        let Some((id, t)) = self.tab_any_session(pack, store, sess) else { return };
        let (Some(b), Some(s)) = (self.browser_for(pack, store), sess.map(String::from)) else { return };
        let node = p["backendNodeId"].as_i64();
        let multiple = p["mode"].as_str() == Some("selectMultiple");
        let me = self.clone();
        tokio::spawn(async move {
            let mut accept: Vec<String> = Vec::new();
            if let Some(n) = node {
                if let Ok(d) = b.cdp.send("DOM.describeNode", json!({ "backendNodeId": n }), Some(&s)).await {
                    accept = accept_list(&d["node"]["attributes"]);
                }
            }
            let request = t.auto.add_prompt(PromptKind::FileChooser, &s, json!({ "node": node, "multiple": multiple, "accept": accept }));
            me.page_event(&t.app_id, &id, "fileChooser", json!({ "requestId": request, "multiple": multiple, "accept": accept }));
            me.arm_expiry(&id, &t, &request, PromptKind::FileChooser);
        });
    }

    /// A `watch` notice from a page agent's world: becomes a `domChanged` page event when the page is armed, the notice
    /// comes from the armed world and the last event is old enough ([`PageAuto::dom_notice`]). `true`: it was a
    /// notice (handled or dropped), not a call for another binding.
    fn watch_binding(&self, pack: &str, store: Store, sess: Option<&str>, p: &Value) -> bool {
        let Some((id, t)) = self.tab_any_session(pack, store, sess) else { return false };
        if p["name"].as_str() != Some(t.auto.watch_bind.as_str()) {
            return false;
        }
        let (Some(s), Some(ctx)) = (sess, p["executionContextId"].as_i64()) else { return true };
        match p["payload"].as_str() {
            Some(crate::engines::autoplan::WATCH_NOTICE) if t.auto.dom_notice(s, ctx, Instant::now()) => {
                self.page_event(&t.app_id, &id, "domChanged", json!({}));
            }
            // Visible hands: the person pressed the agent's cursor (CONTRACT § 3.1.1 `overlayGrab`).
            Some(crate::engines::autoplan::GRAB_NOTICE) if t.auto.grab_notice(s, ctx, Instant::now()) => {
                self.page_event(&t.app_id, &id, "overlayGrab", json!({}));
            }
            // Gathered highlights: the person pressed one of their marks; the Browser asks which (`marks {take}`).
            Some(crate::engines::autoplan::MARK_NOTICE) if t.auto.mark_notice(s, ctx, Instant::now()) => {
                self.page_event(&t.app_id, &id, "marksPressed", json!({}));
            }
            _ => {}
        }
        true
    }

    /// The page-world hook asked to use a powerful API.
    fn on_binding(self: &Arc<Self>, pack: &str, store: Store, sess: Option<&str>, p: &Value) {
        let Some((id, t)) = self.tab_any_session(pack, store, sess) else { return };
        if p["name"].as_str() != Some(t.auto.bind.as_str()) {
            return;
        }
        if let Some(taken) = parse_menu_notice(p["payload"].as_str().unwrap_or("")) {
            t.auto.menu_notice(taken, Instant::now());
            return;
        }
        let (Some(b), Some(s), Some(ctx)) = (self.browser_for(pack, store), sess.map(String::from), p["executionContextId"].as_i64()) else { return };
        let Some((hook_id, perm)) = parse_binding(p["payload"].as_str().unwrap_or("")) else { return };
        let (cdp_name, origin, top) = match (cdp_permission(perm), t.auto.ctx(&s, ctx).and_then(|c| normalize_origin(&c.origin)), normalize_origin(&t.url)) {
            (Some((_, n)), Some(o), Some(top)) => (n, o, top),
            // An opaque or non-web origin cannot be asked about: let the browser say no.
            _ => {
                self.resolve_hook(&b, &t, &s, ctx, &hook_id);
                return;
            }
        };
        let key = (pack.to_string(), store, origin.clone(), perm.to_string());
        let remembered = self.remembered.lock().unwrap().get(&key).copied();
        if let Some(allow) = remembered {
            let me = self.clone();
            tokio::spawn(async move {
                me.set_permission(&b, &top, &origin, cdp_name, allow).await;
                me.resolve_hook(&b, &t, &s, ctx, &hook_id);
            });
            return;
        }
        if t.auto.pending_of(PromptKind::Permission) >= MAX_PENDING_PERMISSIONS {
            let me = self.clone();
            tokio::spawn(async move {
                me.set_permission(&b, &top, &origin, cdp_name, false).await;
                me.resolve_hook(&b, &t, &s, ctx, &hook_id);
            });
            return;
        }
        let request = t.auto.add_prompt(PromptKind::Permission, &s, json!({ "origin": origin, "top": top, "perm": perm, "cdp": cdp_name, "ctx": ctx, "hook": hook_id }));
        self.page_event(&t.app_id, &id, "permission", json!({ "requestId": request, "origin": origin, "permission": perm }));
        self.arm_expiry(&id, &t, &request, PromptKind::Permission);
    }

    async fn set_permission(&self, b: &Arc<Browser>, top: &str, origin: &str, cdp_name: &str, allow: bool) {
        let r = b
            .cdp
            .send(
                "Browser.setPermission",
                json!({ "permission": { "name": cdp_name }, "setting": if allow { "granted" } else { "denied" }, "origin": top, "embeddedOrigin": origin }),
                None,
            )
            .await;
        if let Err(e) = r {
            tracing::warn!(error = %e.message, "could not set a permission");
        }
    }

    /// Let the waiting API call go on (it now meets the browser's own decision).
    fn resolve_hook(&self, b: &Arc<Browser>, t: &Tab, session: &str, ctx: i64, hook_id: &str) {
        let expr = format!("globalThis[{}]({})", json!(t.auto.done), json!(hook_id));
        b.cdp.post("Runtime.evaluate", json!({ "expression": expr, "contextId": ctx }), Some(session));
    }

    /// One-time grants end when the page leaves the origin they were given to.
    fn revoke_once(self: &Arc<Self>, pack: &str, store: Store, t: &Tab, new_origin: &str) {
        let grants = t.auto.take_once();
        if grants.is_empty() {
            return;
        }
        let Some(b) = self.browser_for(pack, store) else { return };
        let keep: Vec<_> = grants.iter().filter(|g| g.0 == new_origin).cloned().collect();
        for g in &keep {
            t.auto.add_once(&g.0, &g.1, &g.2);
        }
        let me = self.clone();
        let stale: Vec<_> = grants.into_iter().filter(|g| g.0 != new_origin).collect();
        tokio::spawn(async move {
            for (origin, top, name) in stale {
                let _ = b.cdp.send("Browser.setPermission", json!({ "permission": { "name": name }, "setting": "prompt", "origin": top, "embeddedOrigin": origin }), None).await;
            }
            let _ = me;
        });
    }

    /// Carry out an answer (or the safe answer after a timeout) for a taken prompt.
    pub(super) async fn finish_prompt(self: &Arc<Self>, t: &Tab, pr: Prompt, ans: Answer) -> MiniResult<Value> {
        let b = self.browser_of(t)?;
        let s = Some(pr.session.as_str());
        match (pr.kind, ans) {
            (PromptKind::Dialog, Answer::Dialog { accept, text }) => {
                let mut params = json!({ "accept": accept });
                if let Some(tx) = text {
                    params["promptText"] = json!(tx);
                }
                b.cdp.send("Page.handleJavaScriptDialog", params, s).await?;
                Ok(json!({}))
            }
            (PromptKind::Auth, Answer::Auth { creds }) => {
                let resp = match creds {
                    // The password goes to the browser and nowhere else: it is not logged or put in an event.
                    Some((user, pass)) => json!({ "response": "ProvideCredentials", "username": user, "password": pass.0 }),
                    None => json!({ "response": "CancelAuth" }),
                };
                b.cdp.send("Fetch.continueWithAuth", json!({ "requestId": pr.extra["fetchId"], "authChallengeResponse": resp }), s).await?;
                Ok(json!({}))
            }
            (PromptKind::Permission, Answer::Permission { allow, remember }) => {
                let x = &pr.extra;
                let (origin, top, perm, name) = (x["origin"].as_str().unwrap_or(""), x["top"].as_str().unwrap_or(""), x["perm"].as_str().unwrap_or(""), x["cdp"].as_str().unwrap_or(""));
                self.set_permission(&b, top, origin, name, allow).await;
                if remember {
                    self.remembered.lock().unwrap().insert((t.pack.clone(), t.store, origin.to_string(), perm.to_string()), allow);
                } else if allow {
                    t.auto.add_once(origin, top, name);
                }
                if let Some(ctx) = x["ctx"].as_i64() {
                    self.resolve_hook(&b, t, &pr.session, ctx, x["hook"].as_str().unwrap_or(""));
                }
                Ok(json!({}))
            }
            (PromptKind::FileChooser, Answer::FileChooser { pick }) => {
                if !pick {
                    // Interception swallowed the chooser: not answering is cancelling.
                    return Ok(json!({ "picked": 0 }));
                }
                let picker = self.picker.get().cloned().ok_or_else(no_picker)?;
                let multiple = pr.extra["multiple"].as_bool().unwrap_or(false);
                let accept: Vec<String> = pr.extra["accept"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
                let req = PickRequest { context: t.context.clone(), multiple, accept, app_id: t.app_id.clone(), view_instance: t.view_instance.clone() };
                let Some(files) = picker.pick(req).await.filter(|f| !f.is_empty()) else { return Ok(json!({ "picked": 0 })) };
                let node = pr.extra["node"].as_i64().ok_or_else(|| err::unsupported("This file chooser did not come from a file input."))?;
                let paths: Vec<String> = files.iter().take(if multiple { 1000 } else { 1 }).map(|p| p.display().to_string()).collect();
                b.cdp.send("DOM.setFileInputFiles", json!({ "files": paths, "backendNodeId": node }), s).await?;
                Ok(json!({ "picked": paths.len() }))
            }
            _ => Err(err::bad_args("That answer does not fit the request.")),
        }
    }

    /// `holdPrompt {id, requestId}`: keep a prompt that was handed to the person alive past its backstop (up to 30
    /// minutes after it was raised). `not_found` when the prompt is gone.
    pub fn hold(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let t = self.tab_of(id, app)?;
        let request = crate::engines::autoplan::request_id(args)?;
        t.auto.hold_prompt(&request, Instant::now()).ok_or_else(|| err::not_found("That request is not waiting for an answer (answered, timed out, or from another page)."))?;
        Ok(json!({}))
    }

    /// `answerDialog | answerPermission | answerAuth | answerFileChooser`.
    pub async fn answer(self: &Arc<Self>, id: &str, app: &str, op: &str, args: &Value) -> MiniResult<Value> {
        let t = self.tab_of(id, app)?;
        let kind = PromptKind::of_op(op).ok_or_else(|| err::not_found(format!("host.webview has no operation {op}.")))?;
        let ans = Answer::parse(op, args)?;
        let request = crate::engines::autoplan::request_id(args)?;
        if matches!(ans, Answer::FileChooser { pick: true }) && self.picker.get().is_none() {
            return Err(no_picker());
        }
        let pr = t.auto.take_prompt(&request, kind).map_err(|e| match e {
            Untaken::NotFound => err::not_found("That request is not waiting for an answer (answered, timed out, or from another page)."),
            Untaken::WrongKind(k) => err::bad_args(format!("That request is a {}, not for {op}.", k.event())),
        })?;
        self.finish_prompt(&t, pr, ans).await
    }
}

fn no_picker() -> MiniError {
    err::unsupported("This Mini cannot show a file dialog for engine pages yet. Cancel the chooser instead.")
}

/// What an unanswered request gets: dismiss, deny, cancel, cancel.
pub(super) fn safe_answer(kind: PromptKind) -> Answer {
    match kind {
        PromptKind::Dialog => Answer::Dialog { accept: false, text: None },
        PromptKind::Permission => Answer::Permission { allow: false, remember: false },
        PromptKind::Auth => Answer::Auth { creds: None },
        PromptKind::FileChooser => Answer::FileChooser { pick: false },
    }
}

pub(super) use super::super::autoplan::auth_scheme;

/// The `accept` attribute of a file input (`describeNode` attributes are a flat name, value list).
pub(super) fn accept_list(attrs: &Value) -> Vec<String> {
    let Some(a) = attrs.as_array() else { return vec![] };
    a.chunks(2)
        .find(|c| c.first().and_then(Value::as_str) == Some("accept"))
        .and_then(|c| c.get(1))
        .and_then(Value::as_str)
        .map(|v| v.split(',').map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()).take(50).collect())
        .unwrap_or_default()
}

/// `Fetch.enable` parameters for a session: always intercepts `Document` requests with `handleAuthRequests: true`
/// so HTTP 401/407 auth challenges reach `Fetch.authRequired` without pausing every subresource (JS, CSS, images,
/// fonts, media, XHR/fetch) over CDP. When `setBlocked` has hosts, adds exact host/subdomain URL patterns so only
/// matching third-party requests are paused and failed.
pub(super) fn fetch_enable_params(blocked: Option<&[String]>) -> Value {
    let mut patterns = Vec::with_capacity(1 + blocked.map_or(0, |h| h.len() * 4));
    patterns.push(json!({ "urlPattern": "*", "resourceType": "Document" }));
    if let Some(hosts) = blocked {
        for h in hosts {
            patterns.push(json!({ "urlPattern": format!("*://{h}/*") }));
            patterns.push(json!({ "urlPattern": format!("*://{h}:*/*") }));
            patterns.push(json!({ "urlPattern": format!("*://*.{h}/*") }));
            patterns.push(json!({ "urlPattern": format!("*://*.{h}:*/*") }));
        }
    }
    json!({ "handleAuthRequests": true, "patterns": patterns })
}

impl Tab {
    fn auth_prompt(&self, session: &str, fetch_id: &str) -> String {
        self.auto.add_prompt(PromptKind::Auth, session, json!({ "fetchId": fetch_id }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schemes_and_accept_lists() {
        assert_eq!(auth_scheme("Basic"), "basic");
        assert_eq!(auth_scheme("negotiate"), "negotiate");
        assert_eq!(auth_scheme("Bearer"), "other");
        let attrs = json!(["id", "f", "type", "file", "accept", "image/PNG, .txt,", "multiple", ""]);
        assert_eq!(accept_list(&attrs), ["image/png", ".txt"]);
        assert!(accept_list(&json!(["id", "f"])).is_empty());
        assert!(accept_list(&Value::Null).is_empty());
    }

    #[test]
    fn unanswered_requests_get_the_safe_answer() {
        assert_eq!(safe_answer(PromptKind::Dialog), Answer::Dialog { accept: false, text: None });
        assert_eq!(safe_answer(PromptKind::Permission), Answer::Permission { allow: false, remember: false });
        assert_eq!(safe_answer(PromptKind::Auth), Answer::Auth { creds: None });
        assert_eq!(safe_answer(PromptKind::FileChooser), Answer::FileChooser { pick: false });
    }

    #[test]
    fn fetch_enable_scopes_to_documents_and_blocked_hosts() {
        let base = fetch_enable_params(None);
        assert_eq!(base["handleAuthRequests"], json!(true));
        assert_eq!(base["patterns"], json!([{ "urlPattern": "*", "resourceType": "Document" }]));

        let hosts = vec!["ads.example".to_string()];
        let with_block = fetch_enable_params(Some(&hosts));
        let patterns = with_block["patterns"].as_array().unwrap();
        assert_eq!(patterns.len(), 5);
        assert_eq!(patterns[0], json!({ "urlPattern": "*", "resourceType": "Document" }));
        assert_eq!(patterns[1], json!({ "urlPattern": "*://ads.example/*" }));
        assert_eq!(patterns[2], json!({ "urlPattern": "*://ads.example:*/*" }));
        assert_eq!(patterns[3], json!({ "urlPattern": "*://*.ads.example/*" }));
        assert_eq!(patterns[4], json!({ "urlPattern": "*://*.ads.example:*/*" }));
    }
}
