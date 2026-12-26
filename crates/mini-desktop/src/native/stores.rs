//! Browser store lifetime, cookie transfer and site-data policies.
use super::*;

impl Native {
    // ------------------------------------------------------------------ cookies (CONTRACT § 3.6)

    /// The webview that stands for a store's cookies: one of its open pages, else a hidden page made for it.
    #[cfg(any(target_os = "linux", windows))]
    fn store_view(&mut self, store: Store) -> MiniResult<&WebView> {
        if self.children.values().any(|c| c.store == store) {
            return self.children.values().find(|c| c.store == store).map(|c| &c.view).ok_or_else(|| MiniError::internal("The page went away."));
        }
        if !self.keepers.contains_key(&store) {
            let keeper = self.build_keeper(store)?;
            self.keepers.insert(store, keeper);
        }
        Ok(&self.keepers[&store].view)
    }

    #[cfg(target_os = "linux")]
    fn build_keeper(&mut self, store: Store) -> MiniResult<Keeper> {
        let scratch = gtk::Box::new(gtk::Orientation::Vertical, 0);
        let view = builder_for(&mut self.contexts, store).with_url("about:blank").build_gtk(&scratch).map_err(|e| MiniError::internal(format!("Could not reach the cookie store: {e}")))?;
        Ok(Keeper { view, _scratch: scratch })
    }

    #[cfg(windows)]
    fn build_keeper(&mut self, store: Store) -> MiniResult<Keeper> {
        let hidden = Bounds { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
        let view = builder_for(&mut self.contexts, store)
            .with_url("about:blank")
            .with_bounds(hidden.to_rect())
            .with_visible(false)
            .with_focused(false)
            .build_as_child(&*self.windows[MAIN_WINDOW].window)
            .map_err(|e| MiniError::internal(format!("Could not reach the cookie store: {e}")))?;
        Ok(Keeper { view })
    }

    pub(super) fn cookies_export(&mut self, store: Store, slot: ReplySlot) {
        // Before macOS 14 a project store would be the shared default store: never read it as the project's.
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        let done: Box<dyn FnOnce(Result<Vec<crate::cookies::Cookie>, String>)> =
            Box::new(move |r| reply_with(&slot, r.map(crate::cookies::export_json).map_err(MiniError::internal)));
        #[cfg(target_os = "macos")]
        crate::macos::export_cookies(store_identifier(store), done);
        #[cfg(target_os = "linux")]
        match self.store_view(store).map(cookie_manager) {
            Ok(Some(cm)) => crate::gtk_cookies::export(&cm, done),
            Ok(None) => done(Err("The cookie store is not available.".into())),
            Err(e) => done(Err(e.message)),
        }
        #[cfg(windows)]
        match self.store_view(store).map(|v| v.webview()) {
            Ok(wv) => crate::win::export_cookies(&wv, done),
            Err(e) => done(Err(e.message)),
        }
    }

    /// `siteData` (X-ray): which other kinds of site data the store keeps per domain. WebKitGTK lists them from the
    /// store's data manager; other engines answer `unsupported` for now, and the Browser leaves the line out.
    pub(super) fn site_data(&mut self, store: Store, slot: ReplySlot) {
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        #[cfg(target_os = "linux")]
        match self.store_view(store) {
            Ok(v) => crate::auto_gtk::site_data(v, Box::new(move |r| reply_with(&slot, r))),
            Err(e) => reply_with(&slot, Err(e)),
        }
        #[cfg(not(target_os = "linux"))]
        reply_with(&slot, Err(automation::err::unsupported("This engine cannot list other site data yet.")));
    }

    /// `clearStore`: every kind of site data of one project profile, and its remembered permissions. The Browser closes
    /// the profile's tabs first; a page still open keeps what it has in memory until it is closed.
    pub(super) fn clear_store(&mut self, store: Store, slot: ReplySlot) {
        if !matches!(store, Store::Project(_)) {
            return reply_with(&slot, Err(MiniError::invalid("Only a project profile can be cleared on its own.")));
        }
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        self.shared.forget_store(store);
        let open = self.children.values().filter(|c| c.store == store).count();
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let done: Box<dyn FnOnce(Result<(), String>)> = Box::new(move |r| reply_with(&slot, r.map(|()| json!({ "cleared": true, "openPages": open })).map_err(MiniError::internal)));
        #[cfg(target_os = "macos")]
        crate::macos::clear_store(store_identifier(store), done);
        #[cfg(target_os = "linux")]
        match self.store_view(store) {
            Ok(view) => crate::auto_gtk::clear_store(view, done),
            Err(e) => done(Err(e.message)),
        }
        #[cfg(windows)]
        {
            let _ = open;
            reply_with(&slot, Err(MiniError::new(ErrorCode::UnsupportedRole, "Clearing one project profile is not built for this system yet.")));
        }
    }

    pub(super) fn cookies_import(&mut self, store: Store, cookies: Vec<crate::cookies::Cookie>, slot: ReplySlot) {
        if let Err(e) = store_supported(store) {
            return reply_with(&slot, Err(e));
        }
        let done: Box<dyn FnOnce(Result<crate::cookies::Report, String>)> = Box::new(move |r| reply_with(&slot, r.map(|r| r.to_json()).map_err(MiniError::internal)));
        #[cfg(target_os = "macos")]
        crate::macos::import_cookies(store_identifier(store), cookies, done);
        #[cfg(target_os = "linux")]
        match self.store_view(store).map(cookie_manager) {
            Ok(Some(cm)) => crate::gtk_cookies::import(&cm, cookies, done),
            Ok(None) => done(Err("The cookie store is not available.".into())),
            Err(e) => done(Err(e.message)),
        }
        #[cfg(windows)]
        match self.store_view(store).map(|v| v.webview()) {
            Ok(wv) => done(crate::win::import_cookies(&wv, cookies)),
            Err(e) => done(Err(e.message)),
        }
    }

    /// `setStorePolicy`: remembered for pages opened later and applied to the store's open pages. Replies when
    /// every open page has answered; a page whose engine cannot apply it makes the call `unsupported`.
    pub(super) fn set_store_policy(&mut self, store: Store, policy: CookiePolicy, slot: ReplySlot) {
        self.shared.set_policy(store, policy);
        let pages: Vec<&Child> = self.children.values().filter(|c| c.store == store).collect();
        if pages.is_empty() {
            return reply_with(&slot, Ok(json!({})));
        }
        let left = Rc::new(std::cell::Cell::new(pages.len()));
        let failed = Rc::new(std::cell::Cell::new(false));
        for c in pages {
            let (slot, left, failed) = (slot.clone(), left.clone(), failed.clone());
            apply_policy(
                c,
                policy,
                Box::new(move |ok| {
                    failed.set(failed.get() || !ok);
                    left.set(left.get() - 1);
                    if left.get() == 0 {
                        reply_with(&slot, if failed.get() { Err(automation::err::unsupported("This engine cannot change the third-party cookie policy of an open page.")) } else { Ok(json!({})) });
                    }
                }),
            );
        }
        // the hidden page that holds the store's cookies when no page is open (it is not a tab: policy only)
        #[cfg(target_os = "linux")]
        for k in self.keeper_views(store) {
            crate::auto_gtk::apply_policy(k, policy);
        }
        #[cfg(not(target_os = "linux"))]
        let _ = self.keeper_views(store);
    }

    /// The hidden view that holds a store's cookies when no page of it is open, if one was made.
    fn keeper_views(&self, store: Store) -> Vec<&WebView> {
        #[cfg(any(target_os = "linux", windows))]
        {
            self.keepers.get(&store).map(|k| vec![&k.view]).unwrap_or_default()
        }
        #[cfg(target_os = "macos")]
        {
            let _ = store;
            Vec::new()
        }
    }
}

/// The fixed data store identifier of a store (macOS 14+; older systems share the default store).
#[cfg(target_os = "macos")]
fn store_identifier(store: Store) -> Option<[u8; 16]> {
    match store {
        Store::Personal => Some(PERSONAL_STORE_ID),
        Store::Agent => Some(AGENT_STORE_ID),
        Store::Private => None,
        Store::Project(k) => Some(project_store_id(k.key())),
    }
}

/// The WebKitGTK cookie manager of the web context a page belongs to.
#[cfg(target_os = "linux")]
fn cookie_manager(view: &WebView) -> Option<webkit2gtk::CookieManager> {
    use webkit2gtk::{WebViewExt as _, WebsiteDataManagerExt as _};
    view.webview().website_data_manager().and_then(|m| m.cookie_manager())
}
