//! Windows that a page opens by script (`window.open`, a form that opens one): "Sign in with …" above all. Such a window talks to the
//! page that opened it, which only the engine can arrange, and only when the window is made at once, inside the page's own call. So the
//! page is made here, off screen, and `newWindow` names it (`popup`); the app opens a tab for it and takes it with
//! `create {popup}`. Nobody takes it: it goes. Linux only, so far: elsewhere the app opens the address in a page that knows no other.
use super::page_maker::{PageMaker, Start};
use super::pages::build_overlay_child;
use super::*;
use std::cell::{Cell, RefCell};
use std::time::Duration;
use webkit2gtk::{NavigationType, URIRequestExt as _, WebViewExt as _};

/// How long a window waits for its app. A page may open an empty one first and send it on once its server has answered.
const UNCLAIMED: Duration = Duration::from_secs(60);
/// At most this many wait at a time; a page that opens more gets them the plain way.
const MOST: usize = 4;

/// A window that was made and that no tab has taken yet.
pub(super) struct Newborn {
    pub view: WebView,
    pub auto: AutoPage,
    pub keys_event: Option<String>,
    pub app_id: String,
    pub win: String,
    pub store: Store,
}

/// Those, by page id.
pub(super) type Newborns = Rc<RefCell<HashMap<String, Newborn>>>;

/// Only a script or a form gets a window that knows its opener. A link has no use for one (`noopener` is what `_blank` means).
fn keeps_its_opener(kind: NavigationType) -> bool {
    matches!(kind, NavigationType::Other | NavigationType::FormSubmitted | NavigationType::FormResubmitted)
}

fn is_web(url: &str) -> bool {
    matches!(scheme_of(url).as_deref(), Some("http") | Some("https"))
}

/// Answer the windows that page `id` opens.
pub(super) fn connect(maker: &PageMaker, view: &WebView, id: &str) {
    let (maker, id) = (maker.clone(), id.to_string());
    view.webview().connect_create(move |opener, action| {
        let url = action.request().and_then(|r| r.uri()).map(|u| u.to_string()).unwrap_or_default();
        if keeps_its_opener(action.navigation_type()) {
            match open(&maker, opener, &id, &url) {
                Ok(Some(window)) => return Some(window),
                Ok(None) => {}
                Err(e) => tracing::warn!("a window opens without the page that opened it: {}", e.message),
            }
        }
        // A popup becomes a new tab in the Browser app; never a stray native window.
        if is_web(&url) {
            maker.emitter(&id).emit("newWindow", json!({ "url": url }));
        }
        None
    });
}

/// Make the window's page. `None`: this app does not take such pages, or too many wait.
fn open(maker: &PageMaker, opener: &webkit2gtk::WebView, opener_id: &str, url: &str) -> MiniResult<Option<gtk::Widget>> {
    let Some((newborns, layer)) = &maker.popups else { return Ok(None) };
    if newborns.borrow().len() >= MOST {
        return Ok(None);
    }
    let id = crate::cap::new_page_id();
    // As large as the page that opens it, which is where its tab will be: a page that looks at its size finds the right one.
    let size = opener.allocation();
    let place = Bounds { x: 0.0, y: 0.0, w: f64::from(size.width().max(1)), h: f64::from(size.height().max(1)) };
    // The related view gives it the opener's process, session and store; the context named here is never used.
    let builder = WebViewBuilder::new().with_incognito(true).with_related_view(opener.clone()).with_bounds(place.to_rect()).with_visible(false).with_focused(false).with_accept_first_mouse(true).with_back_forward_navigation_gestures(true);
    let keys_event = maker.keys_event();
    let (view, auto) = maker.build(builder, &id, &keys_event, Start::default(), |b| build_overlay_child(b, layer, &id, place, false))?;
    let wk = view.webview();
    newborns.borrow_mut().insert(id.clone(), Newborn { view, auto, keys_event, app_id: maker.app_id.clone(), win: maker.win.clone(), store: maker.store });

    // An empty window has no address for a tab yet: its app hears of it when it is sent somewhere.
    let told = Cell::new(false);
    let tell = {
        let (em, id) = (maker.emitter(opener_id), id.clone());
        move |url: &str| {
            if is_web(url) && !told.replace(true) {
                em.emit("newWindow", json!({ "url": url, "popup": id }));
            }
        }
    };
    tell(url);
    // Its first address of its own can show late: at the start of that load the view still names the empty page.
    wk.connect_load_changed(move |wk, _| tell(&wk.uri().unwrap_or_default()));
    let forget = {
        let (newborns, layer, id) = (newborns.clone(), layer.clone(), id);
        move || {
            let gone = newborns.borrow_mut().remove(&id);
            if let Some(gone) = gone {
                layer.positions.borrow_mut().remove(&id);
                crate::auto_gtk::let_go(gone.view);
            }
        }
    };
    // Done before any tab took it, as a sign-in that needs no question is.
    wk.connect_close({
        let forget = forget.clone();
        move |_| forget()
    });
    gtk::glib::timeout_add_local_once(UNCLAIMED, forget);
    Ok(Some(wk.upcast()))
}

impl Native {
    /// `create {popup}`: the tab for a window that a page opened. Its page is there already, and on its way by itself.
    pub(super) fn take_popup(&mut self, id: &str, app_id: &str, win: &str, bounds: Bounds, store: Store, visible: bool) -> MiniResult<Value> {
        if !self.registry.contains(id) {
            return Err(MiniError::new(ErrorCode::Conflict, "The page was cancelled before it opened."));
        }
        let its = self.newborns.borrow().get(id).is_some_and(|n| n.app_id == app_id && n.win == win && n.store == store);
        let Some(born) = its.then(|| self.newborns.borrow_mut().remove(id)).flatten() else {
            return Err(MiniError::not_found("That window has closed."));
        };
        let wk = born.view.webview();
        self.children.insert(
            id.to_string(),
            Child {
                view: born.view,
                auto: born.auto,
                window: win.to_string(),
                store,
                keys_event: born.keys_event,
                bounds,
                last_target: None,
                last_window_height: 0.0,
                last_corners: None,
                last_native_visible: Cell::new(Some(false)),
                watch: Default::default(),
            },
        );
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(store, id.to_string());
        self.place(id, bounds)?;
        self.exec_sync(NativeCmd::SetVisible { id: id.to_string(), visible })?;
        // What it did before anyone listened.
        let (url, title, loading) = (wk.uri().unwrap_or_default().to_string(), wk.title().unwrap_or_default().to_string(), webkit2gtk::WebViewExt::is_loading(&wk));
        self.registry.set_url(id, &url);
        self.registry.set_title(id, &title);
        self.registry.set_loading(id, loading);
        Ok(json!({ "url": url, "title": title, "loading": loading }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_script_and_a_form_keep_the_page_that_opened_a_window_and_a_link_does_not() {
        assert!(keeps_its_opener(NavigationType::Other));
        assert!(keeps_its_opener(NavigationType::FormSubmitted));
        assert!(!keeps_its_opener(NavigationType::LinkClicked));
        assert!(!keeps_its_opener(NavigationType::Reload));
    }
}
